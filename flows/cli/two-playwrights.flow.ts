import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Run with builtwright installed from a folder",
  description:
    "When the project and builtwright load different copies of Playwright, as after `npm link` or a `file:` install, `run` says so and how to fix it, instead of Playwright's bare error.",
  run: async ({ check, parent: { project } }) => {
    // The project gets a copy of its own, while builtwright keeps loading the one in its folder.
    for (const pkg of ["@playwright/test", "playwright"]) {
      const own = join(project.dir, "node_modules", pkg);
      rmSync(own);
      cpSync(join(process.cwd(), "node_modules", pkg), own, { recursive: true, dereference: true });
    }
    await check(
      "`run` names both copies and says to install builtwright from npm",
      async () => {
        const { status, out } = await project.builtwright("run", "--all");
        expect(status).toBe(1);
        expect(out).toContain("Two copies of Playwright are loaded");
        expect(out).toContain("this project's: node_modules/playwright");
        expect(out).toContain("npm install -D builtwright");
        expect(out).not.toContain("Requiring @playwright/test second time");
      },
      { shot: false },
    );
  },
});
