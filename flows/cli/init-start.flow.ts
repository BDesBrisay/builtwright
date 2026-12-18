import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/**
 * A SvelteKit shop with no dev script: `npm run start` runs `node build`, the server
 * adapter-node built, which listens on `PORT`, else 3000.
 */
const files = {
  "shop/package.json": `${JSON.stringify({ name: "shop", private: true, type: "module", devDependencies: { "@sveltejs/kit": "2" }, scripts: { start: "node build" } })}\n`,
  "shop/build/index.js": `import { createServer } from "node:http";
createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><h1>Shop</h1>");
}).listen(Number(process.env.PORT) || 3000);
`,
  "shop/src/routes/+page.svelte": "<h1>Shop</h1>\n",
};

export default defineFlow<{ project: Project }>({
  title: "Set up an app that runs its production build",
  description:
    "When the app's only script serves its production build, such as SvelteKit's `node build` or `react-router-serve`, `init` points the flows at the port that server listens on, not the framework's dev server port.",
  // Sets up and runs a second project: under a heavy load it has taken 100 s.
  slow: true,
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    const inShop = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd shop && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );

    let port = "";
    await check(
      "init starts node build where it listens: on 3000, or on PORT when 3000 is taken",
      async () => {
        const { status, out } = await inShop("init", "--no-install", "--no-ci", "--hooks", "none");
        expect(status, out).toBe(0);
        expect(out).toMatch(
          /Setting up builtwright for SvelteKit \(npm, npm run start at http:\/\/localhost:\d+\)/,
        );
        // Another project's app may hold 3000 on this machine; then this one gets the next free port.
        port = /so this app gets http:\/\/localhost:(\d+)/.exec(out)?.[1] ?? "3000";
        const config = project.read("shop/builtwright.config.ts");
        expect(config).toContain(`app: { command: "npm run start", url: "http://localhost:${port}"`);
        if (port !== "3000") expect(config).toContain(`env: { PORT: "${port}" }`);
      },
      { shot: false },
    );
    await check(
      "the starter flow passes against the production server",
      async () => {
        const { status, out } = await inShop("run", "--all");
        expect(out).toContain(`1 passed against http://localhost:${port}`);
        expect(status, out).toBe(0);
      },
      { shot: false },
    );
  },
});
