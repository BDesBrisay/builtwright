import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests",
  description:
    "With no flows named, `run` picks the tests that run the code changed since the last run, plus each one's parent, and says why. It counts every page and window a test opens, keeps changes a narrower run left out, and ignores a new function until something calls it. A server-side change runs the tests whose requests ran the changed lines.",
  slow: true,
  // Ten runs of the todo app's flows, each starting the app: over the 2 minutes the other cli flows get on CI.
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    // The redirect for a signed-out visit on a line of its own, for the readiness check below.
    project.edit(
      "app.mjs",
      'if (!signedIn) return send(303, "", { location: "/login" });',
      'if (!signedIn) {\n      return send(303, "", { location: "/login" });\n    }',
    );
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
      "a change to server code runs the tests whose requests ran it",
      async () => {
        // Each worker's own copy of the app records the server lines its tests' requests run.
        project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
        const { out } = await project.builtwright("run");
        expect(out).toMatch(/Affected: \d+ of \d+ tests \(\d+ because it runs changed lines of app\.mjs/);
        expect(out).not.toContain("Running every test");
      },
      { shot: false },
    );
    await check(
      "a change to server code no test ran runs no test",
      async () => {
        project.edit("app.mjs", 'send(404, page("Not found"', 'send(404, page("Page not found"');
        project.edit("app.mjs", '"<h1>Not found</h1>"', '"<h1>Page not found</h1>"');
        const { out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
      },
      { shot: false },
    );
    await check(
      "a change to what only the request that checks the app is up runs runs no test",
      async () => {
        // `run` asks for / to see the app is up, signed out: only that request is sent to sign in.
        // Every test is signed in, so none of them runs the redirect's own line (split out above).
        project.edit("app.mjs", '{ location: "/login" });\n    }', '{ location: "/login?next=/" });\n    }');
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a change to app code nothing runs asks for covers, and doesn't blame the page's inline script",
      async () => {
        project.write("mail.mjs", "export const subject = (count) => `${count} todos left`;\n");
        project.edit("builtwright.config.ts", '"todos.js"]', '"todos.js", "mail.mjs"]');
        await project.builtwright("run");
        project.edit("mail.mjs", "todos left", "todos to go");
        const { out } = await project.builtwright("run");
        expect(out).toContain("Running every test: mail.mjs changed, and no test loads it in the browser");
        expect(out).toContain("Add it to the `covers` of the flows that exercise it");
        expect(out).not.toContain("built scripts with no source map");
      },
      { shot: false },
    );
    await check(
      "recording doesn't ask the app for a source map of the page itself",
      async () => {
        // The page has an inline script, whose URL is the page's: there's no /login.map to fetch.
        project.edit(
          "app.mjs",
          "const url = new URL(req.url, `http://localhost:${PORT}`);",
          'const url = new URL(req.url, `http://localhost:${PORT}`);\n  appendFileSync("requests.log", `${url.pathname}\\n`);',
        );
        project.edit(
          "app.mjs",
          'import { readFileSync } from "node:fs";',
          'import { appendFileSync, readFileSync } from "node:fs";',
        );
        const { status, out } = await project.builtwright("run", "--all");
        expect(status, out).toBe(0);
        const requests = project.read("requests.log").split("\n");
        expect(requests).toContain("/todos.js");
        expect(requests.filter((path) => path.endsWith(".map"))).toEqual([]);
      },
      { shot: false },
    );
  },
});
