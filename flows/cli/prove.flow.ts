import { defineFlow, expect } from "proofwright";
import type { Project } from "../project";

const flow = (title: string, assertion: string) => `import { defineFlow, expect } from "proofwright";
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
    const { status, out } = await project.proofwright("prove");
    await check(
      "a flow that checks the change fails without it",
      async () => {
        expect(out).toContain("✓ todos/tagline [work] fails without this change.");
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a flow that only claims to check it is called out",
      async () => expect(out).toContain("! todos/vague [work] passes without this change"),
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
