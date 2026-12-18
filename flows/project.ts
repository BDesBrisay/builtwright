import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

const repo = process.cwd();

/** What a project's own shell would have, without this run's Playwright, builtwright and CI settings. */
const shellEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(?:CI|GITHUB_\w+|PORT|NO_COLOR|FORCE_COLOR|(?:TEST|PW|PLAYWRIGHT_TEST|BUILTWRIGHT)_\w+)$/.test(name),
  ),
);

export type Project = ReturnType<typeof createProject>;

/** A git repo holding the todo app and its flows, deleted when the test's page closes. */
export function createProject(page: Page) {
  const dir = mkdtempSync(join(tmpdir(), "builtwright-flow-"));
  // Usage stats go to a home of the project's own, not the developer's.
  const home = mkdtempSync(join(tmpdir(), "builtwright-home-"));
  const env = { ...shellEnv, BUILTWRIGHT_HOME: home };
  page.once("close", () => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });
  cpSync(join(repo, "selftest/fixture"), dir, { recursive: true });
  mkdirSync(join(dir, "node_modules/@playwright"), { recursive: true });
  for (const pkg of ["@playwright/test", "playwright", "playwright-core", "typescript"]) {
    symlinkSync(join(repo, "node_modules", pkg), join(dir, "node_modules", pkg));
  }
  symlinkSync(repo, join(dir, "node_modules/builtwright"));

  /**
   * Commands still running. When a check times out, the test ends without them: each runs in a
   * process group of its own, stopped with the test, so a nested `run` and the app it started
   * don't keep running (and holding their ports) after the folder is gone.
   */
  const running = new Set<number>();
  page.once("close", () => {
    for (const pid of running) {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {}
    }
  });
  const sh = (command: string, args: string[]) =>
    new Promise<{ status: number | null; out: string }>((resolve, reject) => {
      const child = spawn(command, args, { cwd: dir, env, detached: process.platform !== "win32" });
      if (child.pid) running.add(child.pid);
      child.once("exit", () => child.pid && running.delete(child.pid));
      let out = "";
      child.stdout.on("data", (chunk) => {
        out += chunk;
      });
      child.stderr.on("data", (chunk) => {
        out += chunk;
      });
      child.once("error", reject);
      child.once("close", (status) => resolve({ status, out }));
    });
  const read = (file: string) => readFileSync(join(dir, file), "utf8");
  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  };
  return {
    /** The project's folder. */
    dir,
    read,
    write,
    edit: (file: string, from: string, to: string) => {
      const before = read(file);
      if (!before.includes(from)) throw new Error(`${file} has no "${from}"`);
      write(file, before.replace(from, to));
    },
    builtwright: (...args: string[]) => sh(process.execPath, [join(repo, "dist/cli/index.js"), ...args]),
    commit: async (message: string) => {
      await sh("git", ["add", "-A"]);
      const { status, out } = await sh("git", [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-qm",
        message,
      ]);
      if (status) throw new Error(out);
    },
    git: (...args: string[]) => sh("git", args),
    /** Runs a command in the project's folder. */
    exec: (command: string, ...args: string[]) => sh(command, args),
    /** Adds a span to the usage log, as if another checkout had recorded it. */
    addSpan: (span: object) =>
      writeFileSync(join(home, "metrics/events.jsonl"), `${JSON.stringify(span)}\n`, { flag: "a" }),
    /** The usage spans the CLI recorded for this project. */
    spans: () =>
      readFileSync(join(home, "metrics/events.jsonl"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { kind: string; name: string; attrs: Record<string, unknown> }),
  };
}
