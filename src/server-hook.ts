/**
 * Loaded into every Node process of an app copy that `builtwright run` starts while it records
 * (through `NODE_OPTIONS=--import`). It keeps V8's precise coverage on, and answers on a socket
 * in `BUILTWRIGHT_SERVER_COVERAGE` with what ran since it last answered, so each test gets the
 * server code its own requests ran. It imports nothing from the rest of BuiltWright, so the app
 * loads as little as possible.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread } from "node:worker_threads";

const dir = process.env.BUILTWRIGHT_SERVER_COVERAGE;
/** The app files `run` records against (`RECORD_ENV` in coverage.ts). */
const list = process.env.BUILTWRIGHT_RECORD;

type Coverage = {
  result: {
    scriptId: string;
    url: string;
    functions: {
      functionName: string;
      ranges: { startOffset: number; endOffset: number; count: number }[];
    }[];
  }[];
};

async function start(dir: string, list: string) {
  const { root, files } = JSON.parse(readFileSync(list, "utf8")) as { root: string; files: string[] };
  // Node names modules by their real path, as in /private/var for /var on macOS.
  const real = realpathSync(root);
  const urls = new Set(files.map((file) => pathToFileURL(join(real, file)).href));
  const inside = pathToFileURL(join(real, "/")).href;
  /**
   * Code a framework built from the project's files into a folder of its own, like Next's
   * `.next/server/chunks/*.js`: "mapped" when it names a source map or has one beside it, which
   * `run` reads to find the files. Without one, only its name is sent, so `run` can say why it
   * can't tell which tests a server change affects.
   */
  const bundles = new Map<string, "mapped" | "unmapped" | undefined>();
  const bundleOf = (url: string) => {
    if (!url.startsWith(inside) || url.includes("/node_modules/") || urls.has(url)) return undefined;
    if (!bundles.has(url)) {
      let kind: "mapped" | "unmapped" | undefined;
      try {
        const path = fileURLToPath(url);
        const end = readFileSync(path, "utf8").slice(-1000);
        if (/\/[/*][#@] ?sourceMappingURL=\S+\s*(?:\*\/\s*)?$/.test(end) || existsSync(`${path}.map`))
          kind = "mapped";
        else if (/\.[cm]?js$/.test(path)) kind = "unmapped";
      } catch {}
      bundles.set(url, kind);
    }
    return bundles.get(url);
  };
  /** Vite's module runner names the modules it runs by their path, not a file URL. */
  const href = (url: string) => (url.startsWith("/") ? pathToFileURL(url).href : url);
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  /**
   * Each script's length, from its top-level code's range. After the first take, a script's
   * coverage only lists the functions that ran since, so it's remembered from then.
   */
  const lengths = new Map<string, number>();
  /**
   * The code Node ran, for scripts that aren't the file on disk as written (TypeScript through a
   * loader such as tsx, or anything else a loader changed). It's sent once per script, and the runner
   * keeps it; it reads the script's source map, or its lines when they line up with the file's.
   */
  const sent = new Set<string>();
  let debugging = false;
  const sourceOf = async (script: Coverage["result"][number], length: number | undefined) => {
    if (sent.has(script.url)) return undefined;
    sent.add(script.url);
    try {
      const path = fileURLToPath(href(script.url));
      const text = readFileSync(path, "utf8");
      if (/\.[cm]?js$/.test(path) && text.length === length) return undefined;
      if (!debugging) {
        await session.post("Debugger.enable");
        debugging = true;
      }
      const { scriptSource } = (await session.post("Debugger.getScriptSource", {
        scriptId: script.scriptId,
      })) as { scriptSource: string };
      // What the file held when Node ran it, for source maps that leave its content out (tsx's do).
      return { source: scriptSource, disk: createHash("sha1").update(text).digest("hex") };
    } catch {
      return undefined;
    }
  };
  /** What ran since the last time: taking precise coverage resets its counts. */
  const take = async () => {
    const { result } = (await session.post("Profiler.takePreciseCoverage")) as Coverage;
    const unmapped = result
      .filter((script) => bundleOf(script.url) === "unmapped")
      // Code, not data such as Next's manifests: a function inside it ran, not just its top level.
      .filter((script) =>
        script.functions.some((fn) => fn.ranges[0]!.startOffset > 0 && fn.ranges[0]!.count > 0),
      )
      .map((script) => ({ url: script.url, functions: [], unmapped: true }));
    const scripts = await Promise.all(
      result
        .filter((script) => urls.has(href(script.url)) || bundleOf(script.url) === "mapped")
        .map(async (script) => {
          const top = script.functions.find((fn) => fn.ranges[0]?.startOffset === 0 && !fn.functionName);
          if (top && !lengths.has(script.url)) lengths.set(script.url, top.ranges[0]!.endOffset);
          const length = lengths.get(script.url);
          const { functions } = script;
          return { url: href(script.url), functions, length, ...(await sourceOf(script, length)) };
        }),
    );
    return [...scripts, ...unmapped];
  };
  const socket = join(dir, `${process.pid}.sock`);
  const server = createServer((connection) => {
    connection.once("data", () => {
      take().then(
        (scripts) => connection.end(JSON.stringify(scripts)),
        () => connection.end("[]"),
      );
    });
  });
  server.listen(socket);
  // The socket mustn't keep a process alive that would otherwise exit, like `npm` or a build step.
  server.unref();
  process.once("exit", () => rmSync(socket, { force: true }));
}

// Node runs `--import` in a loader's worker thread too (tsx's, for one). The app's code runs on the
// main thread, and a second profiler and socket in the loader's thread can hang the app's start.
if (dir && list && isMainThread) await start(dir, list).catch(() => {});
