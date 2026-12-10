import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Open the website",
  description: "The website says what BuiltWright is and how to install it.",
  run: async ({ page, check }) => {
    await page.goto("/");
    await check("the headline says it's browser tests for AI-written code", async () => {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Browser tests for\s*AI-written code/);
    });
    await check("the install command is ready to copy", async () => {
      await expect(page.getByText("npm install -D builtwright")).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy install command" })).toBeVisible();
    });
  },
});
