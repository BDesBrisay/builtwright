import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { toPosix, writeIfChanged } from "../discover.js";

const ERROR_RE = /^(.+?)\((\d+),\d+\): error TS\d+: (.*)$/;

/**
 * Type errors in the flows, which Playwright runs without checking. It uses the project's own
 * TypeScript and a config of its own, so the app's tsconfig stays as it is. Undefined when the
 * project has no TypeScript.
 */
export function flowTypeErrors(root: string, work: string, flowsDir: string): string[] | undefined {
  let tsc: string;
  const require = createRequire(join(root, "package.json"));
  try {
    const manifest = require.resolve("typescript/package.json");
    tsc = join(dirname(manifest), JSON.parse(readFileSync(manifest, "utf8")).bin.tsc);
  } catch {
    return undefined;
  }
  /** TypeScript 6+ no longer loads `@types/*` on its own, and flows commonly read `process.env`. */
  let types: string[] = [];
  try {
    require.resolve("@types/node/package.json");
    types = ["node"];
  } catch {}
  const flows = toPosix(relative(work, flowsDir));
  const tsconfig = join(work, "tsconfig.flows.json");
  const config = {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      resolveJsonModule: true,
      esModuleInterop: true,
      types,
    },
    include: [`${flows}/**/*.ts`, `${flows}/**/*.mts`, `${flows}/**/*.cts`],
  };
  writeIfChanged(tsconfig, `${JSON.stringify(config, null, 2)}\n`);
  const result = spawnSync(process.execPath, [tsc, "-p", tsconfig, "--pretty", "false"], {
    cwd: root,
    env: { ...process.env, PWD: root },
    encoding: "utf8",
  });
  return result.stdout
    .split("\n")
    .map((line) => line.match(ERROR_RE))
    .filter((match) => match !== null)
    .map(([, file, line, message]) => `${toPosix(file!)}:${line} ${message}`);
}
