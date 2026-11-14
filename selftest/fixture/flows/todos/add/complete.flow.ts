import { defineFlow, expect } from "proofwright";

export default defineFlow<Record<string, never>, { text: string }>({
  title: "Complete a todo",
  run: async ({ page, check, parent, note }) => {
    note(`Completing "${parent.text}"`);
    await page.getByRole("checkbox").check();
    await check("the counter shows 0 items left", async () => {
      await expect(page.getByRole("status")).toHaveText("0 items left");
    });
  },
});
