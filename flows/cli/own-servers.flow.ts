import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** Counts the visitors in a room. Two flows that share a server see each other. */
const APP = `import { createServer } from "node:http";
let here = 0;
createServer((req, res) => {
  if (req.url === "/enter") here++;
  if (req.url === "/leave") here--;
  res.writeHead(200, { "content-type": "text/html" }).end("<p>" + here + " here</p>");
}).listen(process.env.PORT);
`;
const FLOW = `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "Be alone in the room",
  run: async ({ page, check }) => {
    await page.goto("/enter");
    await page.waitForTimeout(3000);
    await page.goto("/here");
    await check("nobody else is here", () => expect(page.getByText("1 here", { exact: true })).toBeVisible({ timeout: 1000 }), { shot: false });
    await page.goto("/leave");
  },
});
`;

export default defineFlow<{ project: Project }>({
  title: "Run flows in parallel, each against its own server",
  description: "With `{port}` in `app.url`, each worker starts its own copy of the app and signs in to it.",
  slow: true,
  run: async ({ check, parent: { project } }) => {
    await check(
      "the setup signs in to every copy, and all the flows pass",
      async () => {
        const { out } = await project.builtwright("run", "--all", "--", "--workers=2");
        expect(out).toContain("5 passed · 1 failed as expected against a copy of the app per worker");
      },
      { shot: false },
    );
    await check(
      "two flows running at once don't see each other",
      async () => {
        await project.git("rm", "-rqf", "flows");
        project.write("app.mjs", APP);
        project.write("flows/first.flow.ts", FLOW);
        project.write("flows/second.flow.ts", FLOW);
        const config = (url: string) =>
          `import { defineConfig } from "builtwright";\nexport default defineConfig({ app: { command: "node app.mjs", url: "${url}", env: { PORT: "${url.split(":").at(-1)}" } } });\n`;
        project.write("builtwright.config.ts", config("http://localhost:{port}"));
        const own = await project.builtwright("run", "--all", "--", "--workers=2");
        expect(own.out).toContain("2 passed against a copy of the app per worker");

        const port = 20_000 + (process.pid % 20_000);
        project.write("builtwright.config.ts", config(`http://localhost:${port}`));
        const shared = await project.builtwright("run", "--all", "--", "--workers=2");
        expect(shared.out, "sharing one server is what breaks them").toContain("failed against");
      },
      { shot: false },
    );
  },
});
