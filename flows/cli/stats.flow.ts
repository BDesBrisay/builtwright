import { rmSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, expect } from "builtwright";
import type { Project } from "../project";

export default defineFlow<{ project: Project }>({
  title: "See how BuiltWright is doing",
  description:
    "Every command appends its timing and results to a usage log on this machine, which `stats` sums up across projects. Nothing is sent anywhere, and `stats off` stops it.",
  run: async ({ check, parent: { project } }) => {
    await project.builtwright("run", "todos/add");
    await project.builtwright("run", "nope");

    await check(
      "each command records its duration, project and result, with a span per test",
      async () => {
        const spans = project.spans();
        const run = spans.find(
          (span) =>
            span.kind === "command" &&
            span.attrs["builtwright.command"] === "run" &&
            span.attrs["tests.total"],
        );
        expect(run?.attrs["project.name"]).toBe("todos");
        expect(run?.attrs["run.mode"]).toBe("named");
        expect(run?.attrs["tests.passed"]).toBeGreaterThan(0);
        expect(spans.some((span) => span.kind === "test" && span.name.startsWith("todos/add"))).toBe(true);
        const failed = spans.find((span) => span.attrs["builtwright.error"] === "user");
        expect(failed?.attrs["builtwright.error_message"]).toContain('No flow "nope"');
      },
      { shot: false },
    );
    await check(
      "`stats` sums up the commands, runs, tests and errors",
      async () => {
        const { status, out } = await project.builtwright("stats");
        expect(out).toContain("BuiltWright usage:");
        expect(out).toMatch(/^\s+run\s+2\s/m);
        expect(out).toContain("todos");
        expect(out).toContain('No flow "nope"');
        expect(status).toBe(0);
      },
      { shot: false },
    );
    await check(
      "an error that leads into more keeps the reason",
      async () => {
        project.write("flows/broken.flow.ts", "export default {;\n");
        await project.builtwright("run");
        rmSync(join(project.dir, "flows/broken.flow.ts"));
        const failed = project
          .spans()
          .filter((span) => span.attrs["builtwright.error"] === "user")
          .at(-1);
        expect(String(failed?.attrs["builtwright.error_message"])).toMatch(/^Couldn't load the flows: \S/);
      },
      { shot: false },
    );
    await check(
      "two checkouts with the same name show apart, by their folders",
      async () => {
        const run = project.spans().find((span) => span.kind === "command")!;
        project.addSpan({
          ...run,
          attrs: { ...run.attrs, "project.id": "other", "project.root": "/elsewhere/worktrees/todos" },
        });
        const { out } = await project.builtwright("stats");
        expect(out).toMatch(/^\s+todos \(worktrees\/todos\)\s/m);
        expect(out).toMatch(/^\s+todos \(builtwright-flow-\w+\)\s/m);
      },
      { shot: false },
    );
    await check(
      "after `stats off` nothing more is recorded",
      async () => {
        await project.builtwright("stats", "off");
        const before = project.spans().length;
        await project.builtwright("status");
        expect(project.spans().length).toBe(before);
        expect((await project.builtwright("stats")).out).toContain("Recording is off");
      },
      { shot: false },
    );
  },
});
