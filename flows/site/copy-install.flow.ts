import { defineFlow, expect } from "proofwright";

export default defineFlow({
  title: "Copy the install command",
  run: async ({ page, check }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy install command" }).click();
    await check("the command is on the clipboard, and the page says so", async () => {
      await expect(page.getByRole("status")).toHaveText("Install command copied.");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("npm install -D proofwright");
    });
  },
});
