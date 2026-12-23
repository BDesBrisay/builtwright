import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Start an app that listens somewhere else",
  description:
    "When `app.command` starts the app on another port than `app.url` (a dev server's own default), `run` says so and how to point them at the same port, instead of only timing out.",
  run: async ({ check, parent: { project } }) => {
    const port = 23_000 + (process.pid % 9_000);
    // The app listens on the next port up, not the one the config waits on.
    project.edit("builtwright.config.ts", '"node app.mjs"', `"PORT=${port + 1} node app.mjs"`);
    project.edit(
      "builtwright.config.ts",
      '"http://localhost:{port}"',
      `"http://localhost:${port}", timeout: 3`,
    );
    await check(
      "`run` says nothing answered at the app's URL and how to make the app listen there",
      async () => {
        const { status, out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).toContain(
          `\`PORT=${port + 1} node app.mjs\` ran, but nothing answered at http://localhost:${port} within 3s.`,
        );
        expect(out).toContain(`make it use ${port}`);
        expect(status).not.toBe(0);
      },
      { shot: false },
    );
    await check(
      "with `{port}` in the URL and a fixed port in the command, it says to use `{port}` there too",
      async () => {
        project.edit("builtwright.config.ts", `"http://localhost:${port}"`, '"http://localhost:{port}"');
        const { status, out } = await project.builtwright("run", "todos", "--subject", "work");
        expect(out).toContain(`\`PORT=${port + 1}\` keeps the app on one port`);
        expect(out).toContain("Use {port} there too: `PORT={port}`");
        expect(status).not.toBe(0);
      },
      { shot: false },
    );
  },
});
