import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** Starts the todo app from `dir` on `port`, and stops it when the page closes. */
async function startApp(dir: string, port: number, page: { once(event: "close", fn: () => void): void }) {
  const child = spawn(process.execPath, ["app.mjs"], {
    cwd: dir,
    env: { ...process.env, PORT: String(port) },
  });
  page.once("close", () => child.kill());
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", () => resolve());
    child.once("exit", () => reject(new Error(`the app in ${dir} exited`)));
  });
  return child;
}

export default defineFlow<{ project: Project }>({
  title: "Reuse an app that's already running",
  description:
    "With a fixed port and the app already up, `run` says whose app it is and whether it started before the code changed, and `prove` says how to start the old version beside it.",
  run: async ({ page, check, parent: { project } }) => {
    const port = 21_000 + (process.pid % 9_000);
    project.edit("builtwright.config.ts", "http://localhost:{port}", `http://localhost:${port}`);
    const other = mkdtempSync(join(tmpdir(), "builtwright-other-"));
    page.once("close", () => rmSync(other, { recursive: true, force: true }));
    cpSync(join(project.dir, "app.mjs"), join(other, "app.mjs"));
    cpSync(join(project.dir, "todos.js"), join(other, "todos.js"));

    const foreign = await startApp(other, port, page);
    await check(
      "an app started in another folder is named, with how to stop it",
      async () => {
        const { out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).toContain(`! The app at http://localhost:${port} was started in`);
        expect(out).toContain(`not this checkout, so the flows test that copy. Stop it (pid ${foreign.pid})`);
      },
      { shot: false },
    );
    foreign.kill();
    await new Promise((resolve) => foreign.once("exit", resolve));

    await startApp(project.dir, port, page);
    await check(
      "its own app that's older than the code is called stale",
      async () => {
        const later = new Date(Date.now() + 60_000);
        utimesSync(join(project.dir, "todos.js"), later, later);
        const { out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).toMatch(/Using the app already running at .*It started \d+s ago in this folder/);
        expect(out).toContain("! todos.js changed after it started. Restart it");
      },
      { shot: false },
    );

    await check(
      "prove names the app in its way and how to start the old version beside it",
      async () => {
        project.edit(
          "flows/todos/add/complete.flow.ts",
          'title: "Complete a todo",',
          'title: "Complete a todo",\n  description: "Ticking it.",',
        );
        const { status, out } = await project.builtwright("prove");
        expect(status).toBe(1);
        expect(out).toMatch(
          new RegExp(
            `Something is running at http://localhost:${port} \\(pid \\d+, started in .+\\), so \`prove\` can't start`,
          ),
        );
        expect(out).toContain('give each run its own port with `url: "http://localhost:{port}"`');
      },
      { shot: false },
    );
  },
});
