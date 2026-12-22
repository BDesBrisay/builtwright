import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "Set up again in a project that has flows",
  description:
    "Running `init` in a project whose flows are already written, but whose PRODUCT.md is missing, writes a PRODUCT.md that lists those flows and the app the config starts, so `check --ci` passes on the next commit.",
  run: async ({ check, parent: { project } }) => {
    project.edit("builtwright.config.ts", "http://localhost:{port}", "http://localhost:4319");
    await project.exec("rm", "PRODUCT.md");
    await project.commit("Fixed port, no PRODUCT.md");

    await check(
      "PRODUCT.md lists the flows that are already there",
      async () => {
        const { status, out } = await project.builtwright(
          "init",
          "--no-install",
          "--no-ci",
          "--hooks",
          "none",
        );
        expect(status, out).toBe(0);
        const product = project.read("PRODUCT.md");
        expect(product).toContain("- the counter shows 1 item left");
        expect(product).not.toContain("No flows yet.");
      },
      { shot: false },
    );
    await check(
      "PRODUCT.md runs the app the way the config does",
      async () => {
        expect(project.read("PRODUCT.md")).toContain(
          "`node app.mjs` starts the app at http://localhost:4319.",
        );
      },
      { shot: false },
    );
    await project.commit("Set up builtwright again");

    await check(
      "check --ci finds PRODUCT.md up to date",
      async () => {
        const { status, out } = await project.builtwright("check", "--ci", "--base", "HEAD~1");
        expect(out).not.toContain("out of date");
        expect(status, out).toBe(0);
      },
      { shot: false },
    );
  },
});
