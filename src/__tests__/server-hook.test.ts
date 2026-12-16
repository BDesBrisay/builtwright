import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";
import { executedLines, linesUp } from "../coverage.js";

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
writeFileSync(join(dir, "app.mjs"), 'await import("./more.mjs");\nconsole.log("ready");\n');
writeFileSync(join(dir, "more.mjs"), "export const more = 1;\n");
writeFileSync(join(dir, "list.json"), JSON.stringify({ root: dir, files: ["app.mjs", "more.mjs"] }));

/** Starts app.mjs with the hook and the loader, and says whether it got to the end, and which sockets it opened. */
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
      if (out.includes("ready")) opened = readdirSync(sockets);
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
