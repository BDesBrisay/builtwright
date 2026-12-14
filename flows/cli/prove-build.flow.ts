import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const tagline = `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "See the tagline",
  subjects: [{ name: "work" }],
  run: async ({ page, check }) => {
    await check("the tagline shows", async () => {
      await expect(page.getByText("Stay on top of it.")).toBeVisible({ timeout: 1000 });
    });
  },
});
`;

export default defineFlow<{ project: Project }>({
  title: "Prove a change to an app that needs building",
  description:
    "`prove.build` builds the old version first, so `prove` works where git doesn't keep everything the app runs.",
  run: async ({ check, parent: { project } }) => {
    // The app reads a file its build writes, and git ignores, so a fresh checkout can't start.
    project.write(
      "build.mjs",
      'import { mkdirSync, writeFileSync } from "node:fs";\nmkdirSync("built", { recursive: true });\nwriteFileSync("built/title.txt", "Todos");\n',
    );
    project.edit(
      "app.mjs",
      "const PORT =",
      'const title = readFileSync("built/title.txt", "utf8");\nconst PORT =',
    );
    project.edit(".gitignore", ".builtwright/", ".builtwright/\nbuilt/");
    await project.commit("Build the title");
    project.write("built/title.txt", "Todos");

    project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
    project.write("flows/todos/tagline.flow.ts", tagline);
    const unbuilt = await project.builtwright("prove", "--base", "HEAD");
    await check(
      "without a build step, `prove` says how to add one",
      async () => {
        expect(unbuilt.status).not.toBe(0);
        expect(unbuilt.out).toContain('set `prove: { build: "npm run build" }` in the config');
      },
      { shot: false },
    );

    project.edit(
      "builtwright.config.ts",
      "defineConfig({",
      'defineConfig({\n  prove: { build: "node build.mjs" },',
    );
    const { status, out } = await project.builtwright("prove", "--base", "HEAD");
    await check(
      "with one, the old version is built and the flow fails there",
      async () => {
        expect(out).toContain("Building HEAD: node build.mjs");
        expect(out).toContain('✓ todos/tagline [work] fails without this change, at "the tagline shows".');
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
