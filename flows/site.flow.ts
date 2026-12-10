import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Open the website",
  description: "The website says what BuiltWright is, how an agent uses it, and how to start.",
  run: async ({ page, check }) => {
    await page.goto("/");
    await check("the headline says every change is logged and proven", async () => {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        /Every change your agents make,\s*logged and proven/,
      );
    });
    await check("the install command is ready to copy", async () => {
      await expect(page.getByText("npm install -D builtwright", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy install command" })).toBeVisible();
    });
    await check("the quick start shows the install and init commands and what to ask the agent", async () => {
      const start = page.getByRole("region", { name: "Quick start" });
      await expect(start).toContainText("npx builtwright init");
      await expect(start).toContainText("Set up builtwright: fill in PRODUCT.md");
    });
  },
});
