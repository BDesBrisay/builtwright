import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Open the app",
  description: "The home page loads. Replace this starter with the first thing a user does.",
  run: async ({ page, check }) => {
    await page.goto("/");
    await check("the page shows something", async () => {
      const content = page.getByText(/\S/).or(page.locator("img, svg, canvas, video, input"));
      await expect(content.filter({ visible: true }).first()).toBeVisible();
    });
  },
});
