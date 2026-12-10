import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Clear completed todos",
  writes: true,
  run: async ({ page, check }) => {
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Clear completed" }).click();
    await check("the list is empty", async () => {
      await expect(page.getByRole("listitem")).toHaveCount(0);
    });
  },
});
