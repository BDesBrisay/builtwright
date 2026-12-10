import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests",
  description:
    "With no flows named, `run` picks the tests that run the code changed since the last run, plus each one's parent, and says why. It counts every page and window a test opens, keeps changes a narrower run left out, and ignores a new function until something calls it. A server-side change no test loads runs everything.",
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
      "a change running a named flow leaves out still runs on the next plain run",
      async () => {
        project.edit("todos.js", "item.done !== true));", "item.done !== true && true));");
        expect((await project.builtwright("run", "todos/add/complete", "--subject", "work")).status).toBe(0);
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("because it runs changed lines of todos.js");
        expect(out).toContain("✓ todos/add/clear [work]");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "lines that ran before a reload count: changing the checkbox handler runs the complete flow",
      async () => {
        project.edit(
          "todos.js",
          "items[i].done = !items[i].done;",
          "items[i].done = items[i].done !== true;",
        );
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("✓ todos/add/complete [work]");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "adding a function nothing calls runs no test",
      async () => {
        project.edit(
          "todos.js",
          'document.querySelector("#new")',
          'function shout(text) {\n  return text.toUpperCase();\n}\ndocument.querySelector("#new")',
        );
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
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
