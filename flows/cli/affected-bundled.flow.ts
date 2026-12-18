import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const rolldown = join(process.cwd(), "node_modules/.bin/rolldown");

/**
 * Builds the server the way Next's dev server does: one bundle outside the project's files, with
 * an index source map beside it (one section per module, here the app 2 lines down).
 */
const BUILD = `import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

execFileSync(${JSON.stringify(rolldown)}, ["app.mjs", "--platform", "node", "--format", "esm", "--sourcemap", "--file", "server.built.mjs"]);
const code = readFileSync("server.built.mjs", "utf8");
const map = JSON.parse(readFileSync("server.built.mjs.map", "utf8"));
writeFileSync("server.built.mjs", "// Built by the bundler.\\n// Don't edit.\\n" + code);
writeFileSync("server.built.mjs.map", JSON.stringify({ version: 3, sections: [{ offset: { line: 2, column: 0 }, map }] }));
`;

/** The same server bundle with no source map, as production server builds often are. */
const BUILD_NO_MAP = `import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

rmSync("server.built.mjs.map", { force: true });
execFileSync(${JSON.stringify(rolldown)}, ["app.mjs", "--platform", "node", "--format", "esm", "--file", "server.built.mjs"]);
`;

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests of a bundled server",
  description:
    "When a framework such as Next, SvelteKit or React Router runs the server code from a bundle it built (Next's `.next/` chunks) or from modules its dev server compiled, `run` reads their source maps to see which project lines each test's requests ran, so a server change runs only the tests it affects.",
  slow: true,
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    const build = async () => {
      const { status, out } = await project.exec(process.execPath, "build.mjs");
      expect(status, out).toBe(0);
    };
    project.write("build.mjs", BUILD);
    project.write(".gitignore", "node_modules\n.builtwright/\nserver.built.mjs*\n");
    project.edit("builtwright.config.ts", '"node app.mjs"', '"node server.built.mjs"');
    await project.commit("Run the server from a bundle");
    await build();
    const baseline = await project.builtwright("run", "--all");
    expect(baseline.status, baseline.out).toBe(0);
    await check(
      "a change to a server line runs only the tests whose requests ran it",
      async () => {
        project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
        await build();
        const { out } = await project.builtwright("run");
        expect(out).toMatch(/Affected: \d+ of \d+ tests \(\d+ because it runs changed lines of app\.mjs/);
        expect(out).not.toContain("Running every test");
      },
      { shot: false },
    );
    await check(
      "a change to a server line no test ran runs no test",
      async () => {
        project.edit(
          "app.mjs",
          'page("Not found", "<h1>Not found</h1>")',
          'page("Page not found", "<h1>Page not found</h1>")',
        );
        await build();
        const { out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
      },
      { shot: false },
    );
    await check(
      "a change to app code nothing runs doesn't blame the framework's own scripts",
      async () => {
        // Like Next's runtime chunks: the page runs them, and their source map names only the framework's files.
        project.write("runtime.js", "window.framework = 1;\n//# sourceMappingURL=chunk.js.map\n");
        project.write(
          "runtime.js.map",
          JSON.stringify({ version: 3, sources: ["node_modules/framework/runtime.ts"], mappings: "AAAA" }),
        );
        project.edit(
          "app.mjs",
          'if (url.pathname === "/todos.js") {',
          'if (url.pathname.startsWith("/_framework/")) {\n    const file = url.pathname.endsWith(".map") ? "runtime.js.map" : "runtime.js";\n    return send(200, readFileSync(new URL(`./${file}`, import.meta.url)), { "content-type": "text/javascript" });\n  }\n  if (url.pathname === "/todos.js") {',
        );
        project.edit(
          "app.mjs",
          '<script src="/todos.js"></script>',
          '<script src="/_framework/chunk.js"></script><script src="/todos.js"></script>',
        );
        project.write("mail.mjs", "export const subject = (count) => `${count} todos left`;\n");
        project.edit("builtwright.config.ts", '"todos.js"]', '"todos.js", "mail.mjs"]');
        await build();
        const baseline = await project.builtwright("run", "--all");
        expect(baseline.status, baseline.out).toBe(0);
        project.edit("mail.mjs", "todos left", "todos to go");
        const { out } = await project.builtwright("run");
        expect(out).toContain("Running every test: mail.mjs changed, and no test loads it in the browser");
        expect(out).not.toContain("built scripts with no source map");
      },
      { shot: false },
    );
    await check(
      "a server change in a bundle with no source map runs every test and names the bundle",
      async () => {
        // A flow renamed on the way leaves its old name's record behind, which mustn't decide the run.
        project.write("build.mjs", BUILD_NO_MAP);
        await project.exec("mv", "flows/todos/add/clear.flow.ts", "flows/todos/add/clear-done.flow.ts");
        await build();
        const baseline = await project.builtwright("run", "--all");
        expect(baseline.status, baseline.out).toBe(0);
        project.edit("app.mjs", "Stay on top of it.", "Stay on top of it all.");
        await build();
        const { out } = await project.builtwright("run");
        expect(out).toContain("Running every test: app.mjs changed, and no test's requests run it");
        expect(out).toContain("The server runs built code with no source map (server.built.mjs)");
      },
      { shot: false },
    );
  },
});
