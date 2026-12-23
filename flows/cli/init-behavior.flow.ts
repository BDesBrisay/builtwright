import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** A one-page app, set up and committed the way a new user would, before anything else. */
const files = {
  "page/package.json": `${JSON.stringify({ name: "page", private: true, type: "module", scripts: { dev: "node server.js" } })}\n`,
  "page/server.js": `import { createServer } from "node:http";
createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" }).end("<title>Page</title><h1>Page</h1>");
}).listen(Number(process.env.PORT));
`,
};

export default defineFlow<{ project: Project }>({
  title: "Commit straight after setting up",
  description:
    "`init` writes the starter flow into the Behavior section of PRODUCT.md, so a commit made right after it passes `check --ci`, and the first change's behavior diff doesn't list the starter flow as new.",
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    const inPage = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd page && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );

    await check(
      "PRODUCT.md lists the starter flow and its check",
      async () => {
        const { status, out } = await inPage("init", "--no-install", "--no-ci", "--hooks", "none");
        expect(status, out).toBe(0);
        const product = project.read("page/PRODUCT.md");
        expect(product).toContain("### `home`: Open the app");
        expect(product).toContain("- the page shows something");
        expect(product).not.toContain("No flows yet.");
      },
      { shot: false },
    );
    await project.commit("Set up builtwright");

    await check(
      "check --ci finds PRODUCT.md up to date",
      async () => {
        const { status, out } = await inPage("check", "--ci", "--base", "HEAD");
        expect(out).not.toContain("out of date");
        expect(status, out).toBe(0);
      },
      { shot: false },
    );
  },
});
