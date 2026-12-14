import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const flow = (title: string, locator: string) => `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "${title}",
  subjects: [{ name: "work" }],
  run: async ({ page, check }) => {
    await check("it looks the same as last time", async () => {
      await expect(${locator}).toHaveScreenshot();
    });
  },
});
`;

export default defineFlow<{ project: Project }>({
  title: "Prove a change to how something looks",
  description:
    "Screenshot baselines are kept with the flows, so they're committed and `prove` compares the old app with them.",
  run: async ({ check, parent: { project } }) => {
    // A change only a picture shows: no text or role tells a red heading from a black one.
    project.edit("app.mjs", "max-width:480px}", "max-width:480px}h1{color:#c00}");
    project.write("flows/todos/red-title.flow.ts", flow("See the red title", 'page.getByRole("heading")'));
    project.write(
      "flows/todos/add-button.flow.ts",
      flow("See the Add button", 'page.getByRole("button", { name: "Add" })'),
    );
    const first = await project.builtwright(
      "run",
      "todos/red-title",
      "todos/add-button",
      "--",
      "--update-snapshots",
    );
    await check(
      "the baselines are saved next to the flows, where git keeps them",
      async () => {
        expect(first.status, first.out).toBe(0);
        const saved = (await project.git("ls-files", "--others", "--exclude-standard", "flows")).out;
        expect(saved).toMatch(/flows\/__screenshots__\/.*red-title.*\.png/);
        expect(saved).toMatch(/flows\/__screenshots__\/.*add-button.*\.png/);
      },
      { shot: false },
    );

    const { status, out } = await project.builtwright("prove");
    await check(
      "a picture of the change doesn't match the old app",
      async () => {
        expect(out).toContain(
          '✓ todos/red-title [work] fails without this change, at "it looks the same as last time".',
        );
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "a picture of something unchanged matches it, so it isn't counted as proof",
      async () => expect(out).toContain("! todos/add-button [work] passes without this change"),
      { shot: false },
    );
  },
});
