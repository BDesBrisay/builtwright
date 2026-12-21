import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Check a change the last run already covers",
  description:
    "`check` says when the last flow run already covers the change, instead of asking for a run that just happened.",
  run: async ({ check, parent: { project } }) => {
    project.edit("app.mjs", "Clear completed", "Clear done");
    project.edit("flows/todos/add/clear.flow.ts", 'name: "Clear completed"', 'name: "Clear done"');
    await project.builtwright("log", "Rename the clear button", "--note", "Shorter.");
    const run = await project.builtwright("run", "todos/add/clear");
    if (run.status) throw new Error(`The run failed:\n${run.out}`);
    await check(
      "right after a passing run of the changed flow, `check` says it's covered",
      async () => {
        const { status, out } = await project.builtwright("check");
        expect(out).toContain("builtwright check passed, and the last flow run covers this change.");
        expect(out).not.toContain("Verify with");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "after another app change, it asks for a run again",
      async () => {
        project.edit("app.mjs", "Clear done", "Clear finished");
        project.edit("flows/todos/add/clear.flow.ts", 'name: "Clear done"', 'name: "Clear finished"');
        const { out } = await project.builtwright("check");
        expect(out).toContain("Verify with `npx builtwright run todos/add/clear`");
      },
      { shot: false },
    );
  },
});
