import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** What a new SvelteKit app serves: a heading, and no `<title>`. */
const files = {
  "plain/package.json": `${JSON.stringify({ name: "plain", private: true, type: "module", scripts: { dev: "node server.js" } })}\n`,
  "plain/server.js": `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" }).end(readFileSync("index.html"));
}).listen(Number(process.env.PORT));
`,
  "plain/index.html": '<body><div style="display: contents"><h1>Welcome</h1></div></body>\n',
};

export default defineFlow<{ project: Project }>({
  title: "Run the starter flow on a page with no title",
  description:
    "The starter flow `init` writes passes on any app whose home page shows something, with or without a `<title>`, and fails on a blank page.",
  slow: true,
  timeout: 240_000,
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    const inPlain = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd plain && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );
    const { status, out } = await inPlain("init", "--no-install", "--no-ci", "--hooks", "none");
    expect(status, out).toBe(0);
    const config = project.read("plain/builtwright.config.ts");
    project.write(
      "plain/builtwright.config.ts",
      config.replace(/app: \{.*\},/, 'app: { command: "npm run dev", url: "http://localhost:{port}" },'),
    );

    await check(
      "the starter flow passes on a page that has a heading and no title",
      async () => {
        const { status, out } = await inPlain("run", "--all");
        expect(out).toContain("1 passed");
        expect(status, out).toBe(0);
      },
      { shot: false },
    );
    await check(
      "it fails when the page is blank",
      async () => {
        project.write(
          "plain/index.html",
          '<title>Plain</title><style>#root{min-height:100vh}</style><body><div id="root"></div></body>\n',
        );
        const { status, out } = await inPlain("run", "--all");
        expect(out).toContain('at check "the page shows something"');
        expect(status).toBe(1);
      },
      { shot: false },
    );
  },
});
