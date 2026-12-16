/**
 * Loaded into every Node process of an app copy that `builtwright run` starts while it records
 * (through `NODE_OPTIONS=--import`). It keeps V8's precise coverage on, and answers on a socket
 * in `BUILTWRIGHT_SERVER_COVERAGE` with what ran since it last answered, so each test gets the
 * server code its own requests ran. It imports nothing from the rest of BuiltWright, so the app
 * loads as little as possible.
 */
import { readFileSync, realpathSync, rmSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread } from "node:worker_threads";

const dir = process.env.BUILTWRIGHT_SERVER_COVERAGE;
/** The app files `run` records against (`RECORD_ENV` in coverage.ts). */
const list = process.env.BUILTWRIGHT_RECORD;

type Coverage = {
  result: {
    url: string;
    functions: { functionName: string; ranges: { startOffset: number; endOffset: number }[] }[];
  }[];
};

async function start(dir: string, list: string) {
  const { root, files } = JSON.parse(readFileSync(list, "utf8")) as { root: string; files: string[] };
  // Node names modules by their real path, as in /private/var for /var on macOS.
  const real = realpathSync(root);
  const urls = new Set(files.map((file) => pathToFileURL(join(real, file)).href));
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  /**
   * Each script's length, from its top-level code's range. After the first take, a script's
   * coverage only lists the functions that ran since, so it's remembered from then.
   */
  const lengths = new Map<string, number>();
  /** What ran since the last time: taking precise coverage resets its counts. */
  const take = async () => {
    const { result } = (await session.post("Profiler.takePreciseCoverage")) as Coverage;
    return result
      .filter((script) => urls.has(script.url))
      .map((script) => {
        const top = script.functions.find((fn) => fn.ranges[0]?.startOffset === 0 && !fn.functionName);
        if (top && !lengths.has(script.url)) lengths.set(script.url, top.ranges[0]!.endOffset);
        return { ...script, length: lengths.get(script.url) };
      });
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
