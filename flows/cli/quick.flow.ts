import { defineFlow, expect } from "proofwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Run the quick flows",
  description: "`run --quick` leaves out the flows marked `slow`, and whatever is under them.",
  run: async ({ check, parent: { project } }) => {
    project.edit("flows/todos/add/clear.flow.ts", "writes: true,", "slow: true,");
    await check(
      "a quick run skips the slow flow and says so",
      async () => {
        const { status, out } = await project.proofwright("run", "todos/add", "--quick");
        expect(out).toContain("✓ todos/add/complete [work]");
        expect(out).not.toContain("todos/add/clear");
        expect(out).toContain("Quick run: skipped the flows marked slow");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a full run includes it",
      async () => {
        const { out } = await project.proofwright("run", "todos/add/clear");
        expect(out).toContain("✓ todos/add/clear [work]");
      },
      { shot: false },
    );
  },
});
