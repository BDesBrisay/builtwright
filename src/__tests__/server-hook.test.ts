import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";
import { executedLines, linesUp, withoutRepeats } from "../coverage.js";

const dir = mkdtempSync(join(tmpdir(), "bw-hook-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const hook = join(dir, "hook.mjs");
writeFileSync(
  hook,
  ts.transpileModule(readFileSync(new URL("../server-hook.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText,
);
// A loader like tsx's: its hooks run in a worker thread, and compile in another worker while they
// wait for it, as esbuild's transformSync does. That worker gets NODE_OPTIONS' --import too.
writeFileSync(
  join(dir, "hooks.mjs"),
  `import { Worker } from "node:worker_threads";
let worker;
export async function load(url, context, next) {
  if (url.endsWith("more.mjs")) {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    worker ??= new Worker(new URL("./compiler.cjs", import.meta.url), { execArgv: [] });
    worker.unref();
    worker.postMessage(flag);
    if (Atomics.wait(flag, 0, 0, 10_000) === "timed-out") throw new Error("the compiler never answered");
  }
  return next(url, context);
}
`,
);
writeFileSync(
  join(dir, "compiler.cjs"),
  `require("node:worker_threads").parentPort.on("message", (flag) => {
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
`,
);
writeFileSync(
  join(dir, "loader.mjs"),
  'import { register } from "node:module";\nregister("./hooks.mjs", import.meta.url);\n',
);
// It stays up until its stdin closes, so the test can see its socket before the exit removes it.
writeFileSync(
  join(dir, "app.mjs"),
  'await import("./more.mjs");\nconsole.log("ready");\nprocess.stdin.resume();\n',
);
writeFileSync(join(dir, "more.mjs"), "export const more = 1;\n");
writeFileSync(join(dir, "list.json"), JSON.stringify({ root: dir, files: ["app.mjs", "more.mjs"] }));

/**
 * Starts app.mjs with the hook and the loader, and says whether it got to the end, and which sockets
 * it opened. The app waits for its stdin to close, which the test does once it has looked.
 */
const start = (sockets: string) =>
  new Promise<{ ready: boolean; sockets: string[]; out: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", pathToFileURL(join(dir, "loader.mjs")).href, "app.mjs"],
      {
        cwd: dir,
        env: {
          ...process.env,
          BUILTWRIGHT_SERVER_COVERAGE: sockets,
          BUILTWRIGHT_RECORD: join(dir, "list.json"),
          NODE_OPTIONS: `--import ${pathToFileURL(hook).href}`,
        },
      },
    );
    let out = "";
    let opened: string[] = [];
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.includes("ready") && child.stdin.writable) {
        opened = readdirSync(sockets);
        child.stdin.end();
      }
    });
    child.stderr.on("data", (chunk) => {
      out += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve({ ready: out.includes("ready"), sockets: opened, out });
    });
  });

describe("server coverage hook", () => {
  it("lets an app whose loader compiles in a worker start, and answers from the app's own thread", async () => {
    const { ready, sockets, out } = await start(mkdtempSync(join(dir, "s-")));
    expect(out).not.toContain("never answered");
    expect(ready, out).toBe(true);
    expect(sockets, out).toHaveLength(1);
  }, 60_000);
});

describe("code a framework runs from elsewhere", () => {
  it("sends modules Vite's runner names by path, and built chunks with a source map", async () => {
    // Node and Vite name modules by their real path (/private/var for /var on macOS).
    const app = realpathSync(mkdtempSync(join(dir, "fw-")));
    mkdirSync(join(app, ".next"));
    // Vite's module runner: a project file, compiled, evaluated under the file's path.
    writeFileSync(join(app, "page.ts"), "export const page = (n: number) => n + 1;\n");
    // Next's server chunks: built code outside the project's files, with a source map beside it.
    writeFileSync(
      join(app, ".next/chunk.mjs"),
      "export const chunk = 1;\n//# sourceMappingURL=chunk.mjs.map\n",
    );
    writeFileSync(join(app, ".next/plain.mjs"), "export const plain = 1;\n");
    writeFileSync(
      join(app, "server.mjs"),
      `import vm from "node:vm";
import "./.next/chunk.mjs";
import "./.next/plain.mjs";
vm.runInThisContext("globalThis.page = (n) => n + 1;\\n//# sourceMappingURL=data:application/json;base64,e30=", { filename: ${JSON.stringify(join(app, "page.ts"))} });
console.log("ready");
setInterval(() => {}, 1000);
`,
    );
    writeFileSync(join(app, "list.json"), JSON.stringify({ root: app, files: ["page.ts", "server.mjs"] }));
    const sockets = mkdtempSync(join(dir, "s-"));
    const child = spawn(process.execPath, ["server.mjs"], {
      cwd: app,
      env: {
        ...process.env,
        BUILTWRIGHT_SERVER_COVERAGE: sockets,
        BUILTWRIGHT_RECORD: join(app, "list.json"),
        NODE_OPTIONS: `--import ${pathToFileURL(hook).href}`,
      },
    });
    try {
      await new Promise<void>((resolve) =>
        child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve()),
      );
      const [socket] = readdirSync(sockets);
      const answer = await new Promise<string>((resolve) => {
        let out = "";
        const connection = connect(join(sockets, socket!), () => connection.write("take"));
        connection.on("data", (chunk) => {
          out += chunk;
        });
        connection.once("end", () => resolve(out));
      });
      const scripts = JSON.parse(answer) as { url: string; source?: string }[];
      const at = (file: string) =>
        scripts.find((script) => script.url === pathToFileURL(join(app, file)).href);
      expect(at("page.ts")?.source).toContain("globalThis.page");
      expect(at(".next/chunk.mjs")).toBeDefined();
      expect(at(".next/plain.mjs")).toBeUndefined();
    } finally {
      child.kill();
    }
  }, 60_000);
});

describe("TypeScript that Node runs itself", () => {
  const file = "type Id = number;\nconst add = (a: Id, b: Id): Id => a + b;\nadd(1, 2);\n";
  // What Node 24 runs for it: types blanked to spaces, and a sourceURL comment after.
  const ran = `${file.replace("type Id = number;", " ".repeat(17)).replaceAll(": Id", "    ")}\n//# sourceURL=file:///app.ts`;

  it("lines up with the file, so the lines that ran are the file's lines", () => {
    expect(linesUp(ran, file)).toBe(true);
    const top = { ranges: [{ startOffset: 0, endOffset: ran.length, count: 1 }] };
    expect(executedLines(ran.slice(0, file.length), [top])).toEqual([[2, 3]]);
  });

  it("doesn't line up when the code moved", () => {
    expect(linesUp(`"use strict";\n${ran}`, file)).toBe(false);
    expect(linesUp(`${ran}\nconsole.log(1);`, file)).toBe(false);
  });
});

describe("what getting the app ready ran", () => {
  const source = [
    'const greeting = "hi";', // 1: set-up, runs once
    "function handle(first) {", // 2
    "  if (first) warm();", // 3: a request's work
    "  return greeting;", // 4
    "}", // 5
    "function warm() {", // 6
    "  return 1;", // 7: only the first request
    "}", // 8
    "", //
  ].join("\n");
  const at = (text: string) => source.indexOf(text);
  const span = (from: string, to: string, count: number) => ({
    startOffset: at(from),
    endOffset: at(to) + to.length,
    count,
  });
  const url = "file:///app.mjs";

  it("keeps set-up and what only the first request ran, and leaves out what a request runs every time", () => {
    const first = [
      {
        url,
        functions: [
          { ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }] },
          { ranges: [span("function handle", "return greeting;\n}", 1)] },
          { ranges: [span("function warm", "return 1;\n}", 1)] },
        ],
      },
    ];
    // V8 after a take: only the functions that ran since, with counts since.
    const again = [
      {
        url,
        functions: [
          { ranges: [span("function handle", "return greeting;\n}", 1), span("warm();", "warm();", 0)] },
          { ranges: [span("function warm", "return 1;\n}", 0)] },
        ],
      },
    ];
    const [ready] = withoutRepeats(first, again);
    expect(executedLines(source, ready!.functions)).toEqual([
      [1, 1],
      [3, 3],
      [6, 8],
    ]);
  });

  it("leaves scripts the second request didn't run as they were", () => {
    const first = [
      { url, functions: [{ ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }] }] },
    ];
    expect(withoutRepeats(first, [])).toEqual(first);
  });
});
