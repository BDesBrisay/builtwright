import { defineFlow, expect } from "proofwright";

export default defineFlow<{ text: string }>({
  title: "Add a todo",
  description: "Typing a todo and pressing Enter adds it to the list and counts it.",
  subjects: [
    { name: "work", list: "work" },
    { name: "legacy", list: "legacy", expectFail: "the legacy list never counts" },
  ],
  run: async ({ page, check }) => {
    const text = "Write the release notes";
    await page.getByRole("textbox", { name: "New todo" }).fill(text);
    await page.keyboard.press("Enter");
    await check("the todo appears in the list", async () => {
      await expect(page.getByRole("list", { name: "Todos" }).getByRole("listitem")).toHaveText([text]);
    });
    await check("the counter shows 1 item left", async () => {
      await expect(page.getByRole("status")).toHaveText("1 item left");
    });
    return { text };
  },
});
