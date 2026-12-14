import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const flow = (title: string, assertion: string) => `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "${title}",
  subjects: [{ name: "work" }],
  run: async ({ page, check }) => {
    await check("the tagline shows", async () => { await ${assertion}; });
  },
});
`;

export default defineFlow<{ project: Project }>({
  title: "Prove that a flow tests the change",
  description:
    "`prove` runs the changed flows against the app from before the change, where they should fail.",
  run: async ({ check, parent: { project } }) => {
    project.edit("app.mjs", "<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>");
    project.write(
      "flows/todos/tagline.flow.ts",
      flow("See the tagline", 'expect(page.getByText("Stay on top of it.")).toBeVisible({ timeout: 1000 })'),
    );
    project.write(
      "flows/todos/vague.flow.ts",
      flow("See the tagline, vaguely", 'expect(page.getByRole("heading")).toBeVisible()'),
    );
    // Only its wording changes: none of its checks do.
    project.edit(
      "flows/todos/add/complete.flow.ts",
      'title: "Complete a todo",',
      'title: "Complete a todo",\n  description: "Ticking it.",',
    );
    const { status, out } = await project.builtwright("prove");
    await check(
      "a flow that checks the change fails without it",
      async () => {
        expect(out).toContain('✓ todos/tagline [work] fails without this change, at "the tagline shows".');
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a flow that only claims to check it is called out",
      async () => {
        expect(out).toContain("! todos/vague [work] passes without this change");
        expect(out).toContain('This new or changed check passes on the old app too: "the tagline shows"');
      },
      { shot: false },
    );
    await check(
      "a flow whose checks didn't change isn't counted against it",
      async () => {
        expect(out).toContain(
          "· todos/add/complete [work] passes without this change, but none of its checks changed",
        );
        expect(out).not.toContain("! todos/add/complete");
      },
      { shot: false },
    );
    await check(
      "the project is left as it was",
      async () => {
        expect((await project.git("worktree", "list")).out.trim().split("\n")).toHaveLength(1);
        expect(project.read("app.mjs")).toContain("Stay on top of it.");
      },
      { shot: false },
    );
  },
});
