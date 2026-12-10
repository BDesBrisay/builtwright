import { defineFlow, expect } from "proofwright";
import { createProject } from "./project";

export default defineFlow({
  title: "Use Proofwright in a project",
  description: "A todo app with a few flows, each worker running its own copy of it.",
  timeout: 120_000,
  run: async ({ page, check }) => {
    const project = createProject(page);
    project.write("package.json", '{ "name": "todos", "private": true, "type": "module" }\n');
    project.write(".gitignore", "node_modules\n.proofwright/\n");
    project.edit("proofwright.config.ts", "http://localhost:4319", "http://localhost:{port}");
    await project.git("init", "-qb", "main");
    await check(
      "`check` writes what the flows prove into PRODUCT.md",
      async () => {
        const { status, out } = await project.proofwright("check");
        expect(out).toContain("proofwright check passed");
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
