import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

// A panel that slides in from the right, and a check of where it ends up, read the plain way.
const PANEL = `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "Open the panel",
  run: async ({ page, check }) => {
    await page.setContent(
      '<style>@keyframes in { from { transform: translateX(300px) } } aside { position: absolute; left: 0; top: 0; width: 100px; height: 50px; animation: in 1.2s linear }</style><aside aria-label="Panel">Panel</aside>',
    );
    await check("the panel rests at the left edge", async () => {
      const box = (await page.getByRole("complementary", { name: "Panel" }).boundingBox())!;
      expect(box.x).toBe(0);
    }, { shot: false });
  },
});
`;

export default defineFlow<{ project: Project }>({
  title: "Check where things come to rest",
  description:
    "A check waits for the page's animations to end before it runs, so a check that measures a panel sliding in reads where the panel stops, not wherever it happened to be.",
  run: async ({ check, parent: { project } }) => {
    project.write("flows/panel.flow.ts", PANEL);
    await check(
      "a check that measures a sliding panel reads where it stops",
      async () => {
        const { status, out } = await project.builtwright("run", "panel");
        expect(out).toContain("1 passed");
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
