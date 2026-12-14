import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

/** A page titled `name`, on `PORT`. */
const app = (name: string) => `import { createServer } from "node:http";
createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" }).end("<title>${name}</title><h1>${name}</h1>");
}).listen(Number(process.env.PORT), () => console.log("up"));
`;

export default defineFlow<{ project: Project }>({
  title: "Set up next to another project's app",
  description:
    "When another project's app already answers on the usual port, `init` gives this app the next free port, so its flows don't pass against the wrong app.",
  run: async ({ page, check, parent: { project } }) => {
    // Astro's usual port, held by an app started in another folder.
    const other = mkdtempSync(join(tmpdir(), "builtwright-other-"));
    page.once("close", () => rmSync(other, { recursive: true, force: true }));
    writeFileSync(join(other, "app.mjs"), app("Other app"));
    const foreign = spawn(process.execPath, ["app.mjs"], {
      cwd: other,
      env: { ...process.env, PORT: "4321" },
    });
    page.once("close", () => foreign.kill());
    // If something else already holds 4321, it's from another folder too.
    await new Promise((resolve) => {
      foreign.stdout.once("data", resolve);
      foreign.once("exit", resolve);
    });

    project.write(
      "web/package.json",
      `${JSON.stringify({ name: "web", private: true, type: "module", dependencies: { astro: "5" }, scripts: { dev: "node app.mjs" } })}\n`,
    );
    project.write("web/app.mjs", app("Web app"));
    const inWeb = (...args: string[]) =>
      project.exec(
        "sh",
        "-c",
        `cd web && "${process.execPath}" "${join(process.cwd(), "dist/cli/index.js")}" ${args.join(" ")}`,
      );

    let port = "";
    await check(
      "init says the port is taken and gives the app the next free one",
      async () => {
        const { out } = await inWeb("init", "--no-install", "--no-ci", "--hooks", "none");
        expect(out).toMatch(
          /http:\/\/localhost:4321 is taken by an app started in .+ \(pid \d+\), so this app gets http:\/\/localhost:(\d+)/,
        );
        port = /so this app gets http:\/\/localhost:(\d+)/.exec(out)![1]!;
        expect(Number(port)).toBeGreaterThan(4321);
        expect(project.read("web/builtwright.config.ts")).toContain(
          `app: { command: "npm run dev -- --port ${port}", url: "http://localhost:${port}", env: { PORT: "${port}" } }`,
        );
      },
      { shot: false },
    );
    await check(
      "the starter flow runs against this app, not the other one",
      async () => {
        const { status, out } = await inWeb("run", "--all");
        expect(out).toContain(`1 passed against http://localhost:${port}`);
        expect(out).not.toContain("was started in");
        expect(status).toBe(0);
      },
      { shot: false },
    );
  },
});
