import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

const files = {
  "shop/package.json": `${JSON.stringify({ name: "shop", private: true, devDependencies: { vite: "7" }, scripts: { dev: "vite" } })}\n`,
  "shop/vite.config.ts": `import { defineConfig } from "vite";

export default defineConfig({
  server: { hmr: { port: 24678 }, port: 42617 },
});
`,
  "api/package.json": `${JSON.stringify({ name: "api", private: true, type: "module", scripts: { dev: "node --watch server.js" } })}\n`,
  "api/server.js": `import { createServer } from "node:http";
const port = process.env.PORT || 42618;
createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>Notes</title><h1>Notes</h1>")).listen(port);
`,
  "site/package.json": '{ "name": "site", "private": true, "type": "module" }\n',
  "site/index.html": '<!doctype html><title>Site</title><h1></h1><script src="js/site.js"></script>\n',
  "site/js/site.js": 'document.querySelector("h1").textContent = "Site";\n',
  "empty/package.json": '{ "name": "empty", "private": true }\n',
};

export default defineFlow<{ project: Project }>({
  title: "Set up an app that sets its own port, or has no dev script",
  description:
    "`init` reads the port from the framework's config or the app's own server file, so the first `run` finds the app instead of waiting 2 minutes at the framework's usual port. A folder of plain HTML gets a file server, and an app nothing can start gets told so.",
  // Sets up and runs two more projects.
  slow: true,
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    const inApp = (app: string, ...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd ${app} && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );
    const init = (app: string) => inApp(app, "init", "--no-install", "--no-ci", "--hooks", "none");

    await check(
      "init uses the port vite.config.ts sets for the dev server",
      async () => {
        const { status, out } = await init("shop");
        expect(status, out).toBe(0);
        expect(out).toContain("npm run dev at http://localhost:42617");
        expect(project.read("shop/builtwright.config.ts")).toContain('url: "http://localhost:42617"');
      },
      { shot: false },
    );
    await check(
      "init uses the port a Node server falls back to, and the first run passes there",
      async () => {
        const { status, out } = await init("api");
        expect(status, out).toBe(0);
        const run = await inApp("api", "run", "--all");
        expect(run.out).toContain("1 passed against http://localhost:42618");
      },
      { shot: false },
    );
    await check(
      "a folder of plain HTML gets a file server, and the first run passes",
      async () => {
        const { status, out } = await init("site");
        expect(status, out).toBe(0);
        const config = project.read("site/builtwright.config.ts");
        expect(config).toMatch(/command: "python3 -m http\.server \d+ --bind 127\.0\.0\.1 2>\/dev\/null"/);
        expect(config).toContain('include: ["js/**", "index.html"]');
        const run = await inApp("site", "run", "--all");
        expect(run.out).toMatch(/1 passed against http:\/\/127\.0\.0\.1:\d+/);
        expect(run.out).not.toContain('"GET / HTTP');
      },
      { shot: false },
    );
    await check(
      "with nothing to start the app, init says to add a script",
      async () => {
        const { out } = await init("empty");
        expect(out).toContain("package.json has no dev, start or serve script");
      },
      { shot: false },
    );
  },
});
