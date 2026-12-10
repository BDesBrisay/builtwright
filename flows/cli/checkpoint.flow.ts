import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Start children from a checkpoint",
  description:
    "A flow marked `checkpoint: true` saves where it left the browser, and the tests under it start there instead of replaying the chain, until the app's code changes.",
  slow: true,
  run: async ({ check, parent: { project } }) => {
    project.edit(
      "flows/todos/add.flow.ts",
      'title: "Add a todo",',
      'title: "Add a todo",\n  checkpoint: true,',
    );
    const first = await project.builtwright("run", "--all");
    expect(first.status, first.out).toBe(0);
    await check(
      "the next run starts the children from the checkpoint and they pass",
      async () => {
        const { status, out } = await project.builtwright("run", "--all");
        expect(status, out).toBe(0);
        const report = JSON.parse(project.read(".builtwright/report/report.json"));
        const firstStep = (title: string) =>
          report.flows.find((flow: { title: string }) => flow.title === title).steps[0].title;
        expect(firstStep("todos/add/complete [work]")).toBe("Add a todo (from checkpoint)");
        expect(firstStep("todos/add [work]")).toBe("Open a todo list");
      },
      { shot: false },
    );
  },
});
