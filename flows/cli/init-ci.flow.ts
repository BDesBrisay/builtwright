import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Choose where BuiltWright runs",
  description:
    "Setup gives every checkout local pre-merge instructions. GitHub Actions requires an explicit opt-in.",
  run: async ({ check, parent: { project } }) => {
    const workflow = ".github/workflows/builtwright.yml";
    const init = async (...flags: string[]) => {
      const { status, out } = await project.builtwright("init", "--no-install", "--hooks", "none", ...flags);
      expect(status, out).toBe(0);
      return out;
    };

    await check(
      "init asks agents to run the full suite locally before merging and creates no workflow",
      async () => {
        await init();
        expect(existsSync(join(project.dir, workflow))).toBe(false);
        expect(project.read("AGENTS.md")).toMatch(
          /Before merging a PR.*run --all.*locally.*builtwright check/,
        );
        await init("--no-ci");
        expect(existsSync(join(project.dir, workflow))).toBe(false);
      },
      { shot: false },
    );

    await check(
      "init --ci adds the GitHub Actions workflow",
      async () => {
        await init("--ci");
        expect(project.read(workflow)).toContain("run: npx builtwright run");
      },
      { shot: false },
    );

    await check(
      "local setup flags an existing workflow and preserves custom edits even with --force",
      async () => {
        const customized = `${project.read(workflow)}# Custom settings\n`;
        project.write(workflow, customized);
        expect(await init("--force")).toContain("disable the workflow");
        expect(project.read(workflow)).toBe(customized);
      },
      { shot: false },
    );
  },
});
