import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Report the last run's evidence",
  description:
    "`report` prints the last run as markdown for a PR, and says so when the code changed after that run.",
  run: async ({ check, parent: { project } }) => {
    await project.builtwright("run", "todos/add/clear");
    await check(
      "right after a run, the evidence stands on its own",
      async () => {
        const { status, out } = await project.builtwright("report", "--summary");
        expect(out).toContain("1 passed");
        expect(out).not.toContain("The code changed after this run");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "after an app change, it says the evidence is older than the code",
      async () => {
        project.edit("app.mjs", "Clear completed", "Clear done");
        for (const args of [["report"], ["report", "--summary"]]) {
          const { status, out } = await project.builtwright(...args);
          expect(out).toContain("The code changed after this run");
          expect(out).toContain("npx builtwright run");
          expect(status).toBe(0);
        }
      },
      { shot: false },
    );
  },
});
