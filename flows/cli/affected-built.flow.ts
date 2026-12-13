import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const rolldown = join(process.cwd(), "node_modules/.bin/rolldown");

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests of a built app",
  description:
    "When the page runs a minified bundle instead of the source files, `run` reads the bundle's source map to see which source lines each test ran, so a change still runs only the tests it affects. Without a source map it runs everything and says to turn source maps on.",
  slow: true,
  run: async ({ check, parent: { project } }) => {
    const build = async (sourcemap = true) => {
      await project.exec("rm", "-rf", "dist");
      const args = ["todos.js", "--format", "iife", "--minify", "--file", "dist/app.js"];
      const { status, out } = await project.exec(rolldown, ...(sourcemap ? [...args, "--sourcemap"] : args));
      expect(status, out).toBe(0);
    };
    project.write(".gitignore", "node_modules\n.builtwright/\ndist/\n");
    project.edit("app.mjs", '<script src="/todos.js"></script>', '<script src="/assets/app.js"></script>');
    project.edit(
      "app.mjs",
      'if (url.pathname === "/todos.js") {',
      'if (url.pathname.startsWith("/assets/")) {\n    return send(200, readFileSync(new URL(`./dist/${url.pathname.slice(8)}`, import.meta.url)), {\n      "content-type": "text/javascript",\n    });\n  }\n  if (url.pathname === "/todos.js") {',
    );
    await project.commit("Serve a built bundle");
    await build();
    const baseline = await project.builtwright("run", "--all");
    expect(baseline.status, baseline.out).toBe(0);

    await check(
      "a change to the Clear completed handler runs only the clear flow and its parent",
      async () => {
        project.edit(
          "todos.js",
          "save(load().filter((item) => !item.done));",
          "save(load().filter((item) => item.done !== true));",
        );
        await build();
        const { status, out } = await project.builtwright("run");
        expect(out).toContain("Affected: 2 of 6 tests");
        expect(out).toContain("because it runs changed lines of todos.js");
        expect(out).toContain("✓ todos/add/clear [work]");
        expect(out).not.toContain("todos/add/complete");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "without a source map, a change runs every test and says to turn source maps on",
      async () => {
        await build(false);
        project.edit("todos.js", "item.done !== true));", "item.done !== true && true));");
        // The first run with the new bundle records that it has no map; the change is still due.
        await project.builtwright("run", "--all");
        project.edit("todos.js", "&& true));", "&& !false));");
        await build(false);
        const { out } = await project.builtwright("run");
        expect(out).toContain("Running every test: todos.js changed, and no test loads it in the browser");
        expect(out).toContain("built scripts with no source map (/assets/app.js)");
      },
      { shot: false },
    );
  },
});
