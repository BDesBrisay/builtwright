import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Clear completed todos",
  writes: true,
  run: async ({ page, check }) => {
    // Clears in a second window the flow opens itself, with this window's saved list.
    const browser = page.context().browser()!;
    const other = await browser.newContext({ storageState: await page.context().storageState() });
    const tab = await other.newPage();
    await tab.goto(page.url());
    await tab.getByRole("checkbox").check();
    await tab.getByRole("button", { name: "Clear completed" }).click();
    await check("the list is empty", async () => {
      await expect(tab.getByRole("listitem")).toHaveCount(0);
    });
    await other.close();
  },
});
