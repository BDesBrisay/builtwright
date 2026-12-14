import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Work in a checkout with a link to a folder",
  description:
    "An untracked link to a folder, like a shared data or cache folder, doesn't break `check` or `run`.",
  run: async ({ check, parent: { project } }) => {
    project.write("shared/notes.txt", "kept outside the flows\n");
    symlinkSync(join(project.dir, "shared"), join(project.dir, "flows/shared"));
    await check(
      "`check` reads past the link",
      async () => {
        const { status, out } = await project.builtwright("check");
        expect(out).not.toContain("EISDIR");
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
