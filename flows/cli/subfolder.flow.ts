import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** An app in a subfolder of its repo, as in a monorepo. */
const files = {
  "apps/web/package.json": '{ "name": "web", "private": true, "type": "module" }\n',
  "apps/web/builtwright.config.ts": `import { defineConfig } from "builtwright";
export default defineConfig({
  app: { command: "node server.mjs", url: "http://localhost:{port}" },
  coverage: { include: ["*.js", "server.mjs"] },
});
`,
  "apps/web/server.mjs": `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
createServer((req, res) => {
  if (decodeURI(req.url) === "/été.js")
    return res.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync("été.js"));
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end('<title>Web</title><h1></h1><script type="module" src="/été.js"></script>');
}).listen(Number(process.env.PORT));
`,
  "apps/web/été.js": 'document.querySelector("h1").textContent = "Summer";\n',
  "apps/web/flows/home.flow.ts": `import { defineFlow, expect } from "builtwright";
export default defineFlow({
  title: "Open the app",
  description: "The page is headed Summer.",
  run: async ({ page, check }) => {
    await page.goto("/");
    await check("the heading says Summer", async () => {
      await expect(page.getByRole("heading")).toHaveText("Summer", { timeout: 2000 });
    });
  },
});
`,
};

export default defineFlow<{ project: Project }>({
  title: "Run the affected tests of an app in a subfolder",
  description:
    "In a repo whose app sits in a subfolder, such as a monorepo, `run` sees every edit to it, even next to a link to a folder and in files with accented names. An edit that breaks the app fails instead of reading as nothing to run.",
  // Five runs, each starting the app.
  slow: true,
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    await project.commit("Web app");
    mkdirSync(join(project.dir, "data"));
    symlinkSync(join(project.dir, "data"), join(project.dir, "apps/web/data"));
    const run = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd apps/web && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" run ${args.join(" ")}`,
      );
    const baseline = await run("--all");
    expect(baseline.status, baseline.out).toBe(0);
    // The first edit differs from what git has; the second only from the first.
    project.edit("apps/web/été.js", '"Summer";', '"Summer"; // the season');
    const harmless = await run();
    expect(harmless.status, harmless.out).toBe(0);

    await check(
      "an edit that breaks the page, on top of an earlier edit, runs its test and fails",
      async () => {
        project.edit("apps/web/été.js", '"Summer"', '"Winter"');
        const { status, out } = await run();
        expect(out).toContain("it runs changed lines of été.js");
        expect(out).toContain('Received: "Winter"');
        expect(status).not.toBe(0);
      },
      { shot: false },
    );
    await check(
      "with the page fixed, the failed test runs again and passes, and then nothing is left to run",
      async () => {
        project.edit("apps/web/été.js", '"Winter"', '"Summer"');
        const fixed = await run();
        expect(fixed.out).toContain("1 passed");
        const { status, out } = await run();
        expect(out).toContain("Nothing to run");
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
