import { defineFlow, expect } from "proofwright";

export default defineFlow({
  title: "Open a todo list",
  description: "A signed-in user lands on a todo list.",
  tags: ["@smoke"],
  subjects: [
    { name: "work", list: "work", note: "A normal list" },
    { name: "legacy", list: "legacy", note: "A list from before the counter fix" },
  ],
  run: async ({ page, check, subject }) => {
    await page.goto(`/todos?list=${subject.list}`);
    await check("the list's name shows", async () => {
      await expect(page.getByText(`List: ${subject.list}`)).toBeVisible();
    });
  },
});
