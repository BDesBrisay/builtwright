import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Hand the project to another agent",
  description:
    "The roadmap and work log live in the repo, so any agent can read where the last one stopped and carry on.",
  run: async ({ check, parent: { project } }) => {
    project.write("ROADMAP.md", "# Roadmap\n\n## Now\n\nDue dates, half done.\n");
    project.write("worklog/2026-01-01-0900-start.md", "# Started the app\n");
    await project.commit("Start a work log");
    await project.git("branch", "-f", "main");
    project.edit("app.mjs", "Clear completed", "Clear done");
    project.edit("flows/todos/add/clear.flow.ts", "Clear completed", "Clear done");

    await check(
      "a change without a work-log entry fails `check`",
      async () => {
        const { status, out } = await project.builtwright("check");
        expect(out).toContain("App code changed but the work log didn't");
        expect(status).toBe(1);
      },
      { shot: false },
    );
    await check(
      "an entry that still has its TODO fails too, and a filled-in one passes",
      async () => {
        await project.builtwright("log", "Rename the clear button");
        expect((await project.builtwright("check")).out).toContain("still has its TODO");
        await project.git("clean", "-fdq", "worklog");
        await project.builtwright(
          "log",
          "Rename the clear button",
          "--note",
          "Shorter. The tooltip is left.",
        );
        expect((await project.builtwright("check")).out).toContain("builtwright check passed");
      },
      { shot: false },
    );
    await check(
      "a `log` of several sentences is a title and its note",
      async () => {
        await project.git("clean", "-fdq", "worklog");
        const { out } = await project.builtwright(
          "log",
          "Rename the clear button. Shorter. The tooltip is left.",
        );
        const file = /worklog\/\S+-rename-the-clear-button\.md/.exec(out)?.[0];
        expect(file).toBeTruthy();
        expect(project.read(file!)).toMatch(
          /^# Rename the clear button\n[\s\S]*\nShorter\. The tooltip is left\.\n$/,
        );
        expect((await project.builtwright("check")).out).toContain("builtwright check passed");
      },
      { shot: false },
    );
    await check(
      "`status` tells the next agent the plan, the latest work and what isn't verified",
      async () => {
        const { out } = await project.builtwright("status");
        expect(out).toContain("On `feature`");
        expect(out).toContain("`app.mjs`");
        expect(out).toContain("These changes haven't been through a flow run yet.");
        expect(out).toContain("Due dates, half done.");
        expect(out).toContain("Shorter. The tooltip is left.");
        expect(out.indexOf("Rename the clear button")).toBeLessThan(out.indexOf("Started the app"));
      },
      { shot: false },
    );
    await check(
      "on the branch it compares against, `status` just names the branch",
      async () => {
        await project.git("checkout", "-q", "main");
        const { out } = await project.builtwright("status");
        expect(out).toContain("- On `main`.");
        expect(out).not.toContain("ahead of `main`");
      },
      { shot: false },
    );
  },
});
