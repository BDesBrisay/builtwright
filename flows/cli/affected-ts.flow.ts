import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** A loader like tsx: it compiles each .ts file as Node loads it, with an inline source map that leaves the source out. */
const HOOKS = `import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export async function load(url, context, next) {
  if (!url.endsWith(".ts")) return next(url, context);
  const path = fileURLToPath(url);
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    fileName: path,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, inlineSourceMap: true },
  });
  return { format: "module", source: outputText, shortCircuit: true };
}
`;

export default defineFlow<{ project: Project }>({
  title: "Run only the affected tests of a TypeScript server",
  description:
    "When the app's server is TypeScript that a loader such as tsx compiles as Node loads it, `run` reads the source map of the code Node ran, so a server change runs only the tests whose requests ran the changed lines, and a change to types alone runs none.",
  slow: true,
  run: async ({ check, parent: { project } }) => {
    project.write("ts-hooks.mjs", HOOKS);
    project.write(
      "ts-loader.mjs",
      'import { register } from "node:module";\n\nregister("./ts-hooks.mjs", import.meta.url);\n',
    );
    await project.git("mv", "app.mjs", "app.ts");
    project.edit(
      "app.ts",
      "const page = (title, body) =>",
      "type Html = string;\n\nconst page = (title: string, body: string): Html =>",
    );
    project.edit("app.ts", "const todos = (list) =>", "const todos = (list: string): Html =>");
    project.edit(
      "app.ts",
      "const send = (status, body, headers = {}) =>",
      "const send = (status: number, body: Html | Buffer, headers: Record<string, string> = {}) =>",
    );
    project.edit("builtwright.config.ts", '"node app.mjs"', '"node --import ./ts-loader.mjs app.ts"');
    project.edit("builtwright.config.ts", '"app.mjs"', '"app.ts"');
    await project.commit("Server in TypeScript");
    const baseline = await project.builtwright("run", "--all");
    expect(baseline.status, baseline.out).toBe(0);
    await check(
      "a change to a server line runs only the tests whose requests ran it",
      async () => {
        project.edit("app.ts", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
        const { out } = await project.builtwright("run");
        expect(out).toMatch(/Affected: \d+ of \d+ tests \(\d+ because it runs changed lines of app\.ts/);
        expect(out).not.toContain("Running every test");
      },
      { shot: false },
    );
    await check(
      "a change to a server line no test ran runs no test",
      async () => {
        project.edit(
          "app.ts",
          'page("Not found", "<h1>Not found</h1>")',
          'page("Page not found", "<h1>Page not found</h1>")',
        );
        const { out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
      },
      { shot: false },
    );
    await check(
      "a change to types alone runs no test",
      async () => {
        project.edit("app.ts", "type Html = string;", 'type Html = `<${string}` | "";');
        const { out } = await project.builtwright("run");
        expect(out).toContain("Nothing to run");
      },
      { shot: false },
    );
  },
});
