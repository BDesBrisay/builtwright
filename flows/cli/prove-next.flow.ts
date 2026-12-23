import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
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
  title: "Prove a change to a Next.js app",
  description:
    "Next.js won't load packages linked from outside its folder, so `prove` gives the old version its own copy of `node_modules` there.",
  run: async ({ check, parent: { project } }) => {
    // Stands in for Next: like Turbopack, it stops when its packages are really somewhere else.
    project.write(
      "package.json",
      '{ "name": "todos", "private": true, "type": "module", "dependencies": { "next": "16" } }\n',
    );
    project.edit(
      "app.mjs",
      "const PORT =",
      `import { realpathSync } from "node:fs";
if (!realpathSync("node_modules").startsWith(realpathSync("."))) throw new Error("Could not find the Next.js package");
const PORT =`,
    );
    // Packages of its own, as npm installs them, not links to this repo's.
    for (const pkg of [
      "@playwright/test",
      "playwright",
      "playwright-core",
      "builtwright/dist",
      "builtwright/templates",
      "builtwright/package.json",
    ]) {
      const from = pkg.startsWith("builtwright/")
        ? join(process.cwd(), pkg.slice("builtwright/".length))
        : join(process.cwd(), "node_modules", pkg);
      const to = join(project.dir, "node_modules", pkg);
      if (pkg === "builtwright/dist") rmSync(join(project.dir, "node_modules/builtwright"));
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true, dereference: true });
    }
    await project.commit("A Next app");
    project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
    project.write("flows/todos/tagline.flow.ts", tagline);
    const { status, out } = await project.exec(
      process.execPath,
      "node_modules/builtwright/dist/cli/index.js",
      "prove",
      "--base",
      "HEAD",
    );
    await check(
      "the old version starts, and the flow fails there",
      async () => {
        expect(out).toContain('✓ todos/tagline [work] fails without this change, at "the tagline shows".');
        expect(status, out).toBe(0);
      },
      { shot: false },
    );
    await check(
      "the project keeps its packages, and no old copy is left",
      async () => {
        expect((await project.exec("ls", "node_modules/@playwright/test/package.json")).status).toBe(0);
        expect((await project.git("worktree", "list")).out.trim().split("\n")).toHaveLength(1);
      },
      { shot: false },
    );
  },
});
