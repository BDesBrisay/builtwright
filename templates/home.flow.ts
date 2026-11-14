import { defineFlow, expect } from "proofwright";

export default defineFlow({
  title: "Open the app",
  description: "The home page loads. Replace this starter with the first thing a user does.",
  run: async ({ page, check }) => {
    await page.goto("/");
    await check("the page has a title", async () => {
      await expect(page).toHaveTitle(/.+/);
    });
  },
});
