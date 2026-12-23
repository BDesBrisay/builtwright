import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "List the tests without running them",
  description:
    "Playwright's `--list` names the tests that would run, and leaves the last run's evidence as it was.",
  run: async ({ check, parent: { project } }) => {
    await project.builtwright("run", "todos/add/clear");
    const listed = [
      await project.builtwright("run", "todos/add", "--", "--list"),
      await project.exec(
        process.execPath,
        "node_modules/@playwright/test/cli.js",
        "test",
        "-c",
        "builtwright.config.ts",
        "--list",
      ),
    ];
    await check(
      "it names each test, through builtwright or Playwright itself",
      async () => {
        for (const { status, out } of listed) {
          expect(out).toContain("todos/add/complete [work]");
          expect(out).not.toContain("0 passed");
          expect(status, out).toBe(0);
        }
      },
      { shot: false },
    );
    await check(
      "the last run's evidence is still there",
      async () => {
        const { out } = await project.builtwright("report", "--summary");
        expect(out).toContain("1 passed");
        expect(out).toContain("todos/add/clear");
      },
      { shot: false },
    );
  },
});
