import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** A notes app with no `src/`: its server, its script and its page sit side by side. */
const files = {
  "notes/package.json": `${JSON.stringify({ name: "notes", private: true, type: "module", scripts: { dev: "node server.js" } })}\n`,
  "notes/server.js": `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
createServer((req, res) => {
  if (req.url === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync("app.js"));
  res.writeHead(200, { "content-type": "text/html" }).end(readFileSync("index.html"));
}).listen(Number(process.env.PORT));
`,
  "notes/app.js": 'document.querySelector("h1").textContent = "Notes";\n',
  "notes/index.html": '<title>Notes</title><h1></h1><script type="module" src="/app.js"></script>\n',
  "notes/vite.config.js": "export default {};\n",
  "notes/eslint.config.js": "export default [];\n",
};

export default defineFlow<{ project: Project }>({
  title: "Set up a small app with its code at the top",
  description:
    "An app whose `server.js` and `app.js` sit next to its `package.json` gets them counted as app code, so `check` asks for a flow when they change.",
  run: async ({ check, parent: { project } }) => {
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    const inNotes = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd notes && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );

    await check(
      "init counts the files at the top as app code, and leaves out tool configs",
      async () => {
        const { status, out } = await inNotes("init", "--no-install", "--no-ci", "--hooks", "none");
        expect(status, out).toBe(0);
        expect(project.read("notes/builtwright.config.ts")).toContain(
          'coverage: { include: ["app.js", "index.html", "server.js"] }',
        );
      },
      { shot: false },
    );
    await project.commit("Notes app");

    await check(
      "check asks for a flow when app.js changes",
      async () => {
        project.edit("notes/app.js", '"Notes"', '"My notes"');
        // The notes app is committed, so only this edit is new.
        const { status, out } = await inNotes("check", "--base", "HEAD");
        expect(out).toContain("app.js");
        expect(status).not.toBe(0);
      },
      { shot: false },
    );
  },
});
