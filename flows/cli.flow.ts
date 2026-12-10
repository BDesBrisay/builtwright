import { defineFlow, expect } from "builtwright";
import { createProject } from "./project";

export default defineFlow({
  title: "Use BuiltWright in a project",
  description: "A todo app with a few flows, each worker running its own copy of it.",
  timeout: 120_000,
  // The CLI runs in Node, where the browser can't see which code it loads.
  covers: ["src/**", "templates/**"],
  run: async ({ page, check }) => {
    const project = createProject(page);
    project.write("package.json", '{ "name": "todos", "private": true, "type": "module" }\n');
    project.write(".gitignore", "node_modules\n.builtwright/\n");
    project.edit("builtwright.config.ts", "http://localhost:4319", "http://localhost:{port}");
    await project.git("init", "-qb", "main");
    await check(
      "`check` writes what the flows prove into PRODUCT.md",
      async () => {
        const { status, out } = await project.builtwright("check");
        expect(out).toContain("builtwright check passed");
        expect(status).toBe(0);
        expect(project.read("PRODUCT.md")).toContain("- the counter shows 1 item left");
      },
      { shot: false },
    );
    await project.commit("Todo app");
    await project.git("checkout", "-qb", "feature");
    return { project };
  },
});
