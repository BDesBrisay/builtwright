import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests",
  description:
    "With no flows named, `run` picks the tests that run the code changed since the last run, plus each one's parent, and says why. A server-side change no test loads runs everything.",
  slow: true,
  run: async ({ check, parent: { project } }) => {
    const baseline = await project.builtwright("run", "--all");
    expect(baseline.status, baseline.out).toBe(0);
    await check(
      "with nothing changed, nothing runs",
      async () => {
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a change to the Clear completed handler runs only the clear flow and its parent",
      async () => {
        project.edit(
          "todos.js",
          "save(load().filter((item) => !item.done));",
          "save(load().filter((item) => item.done !== true));",
        );
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("Affected: 2 of 6 tests");
        expect(out).toContain("✓ todos/add/clear [work]");
        expect(out).toContain("✓ todos/add [work]");
        expect(out).not.toContain("todos/add/complete");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a change to server code no test loads runs every test",
      async () => {
        project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
        const { out } = await project.builtwright("run");
        expect(out).toContain("Running every test: app.mjs changed, and no test loads it in the browser");
      },
      { shot: false },
    );
  },
});
