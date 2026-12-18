import { spawn } from "node:child_process";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Check a deployed copy of the app",
  description:
    "`run --base-url` tests an app that's already deployed, such as staging. The local changes don't say what changed there, so it runs every flow.",
  run: async ({ page, check, parent: { project } }) => {
    await check(
      "a local run records what each test runs",
      async () => {
        const { status, out } = await project.builtwright("run", "--all", "--subject", "work");
        expect(out).toMatch(/\d+ passed/);
        expect(status).toBe(0);
      },
      { shot: false },
    );

    // The "deployed" copy: the same app, started on its own.
    const port = 22_000 + (process.pid % 9_000);
    const deployed = spawn(process.execPath, ["app.mjs"], {
      cwd: project.dir,
      env: { ...process.env, PORT: String(port) },
    });
    page.once("close", () => deployed.kill());
    await new Promise((resolve) => deployed.stdout.once("data", resolve));

    await check(
      "with nothing changed locally, it still runs every flow against the deployed URL, minus those that write",
      async () => {
        const { status, out } = await project.builtwright(
          "run",
          "--base-url",
          `http://localhost:${port}`,
          "--read-only",
          "--subject",
          "work",
        );
        expect(out).not.toContain("Nothing to run");
        expect(out).toContain(`3 passed · 1 skipped against http://localhost:${port}`);
        expect(out).toMatch(/todos\/add\/clear \[work\] +skipped: Changes data/);
        expect(status).toBe(0);
      },
      { shot: false },
    );

    deployed.kill();
    await check(
      "once the deployed copy is gone, a plain run starts the local app again",
      async () => {
        const { status, out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).not.toContain("Nothing answers");
        expect(out).toMatch(/\d+ passed/);
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a plain run starts the app even when the last run saved another config's URL",
      async () => {
        // As 0.2.0 left it after a --base-url run, or a run with `-c` and a config that starts nothing.
        const file = ".builtwright/settings.json";
        const saved = JSON.parse(project.read(file));
        project.write(
          file,
          JSON.stringify({ ...saved, baseURL: `http://localhost:${port}`, startsApp: false }),
        );
        const { status, out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).not.toContain("Nothing answers");
        expect(out).toMatch(/\d+ passed/);
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
