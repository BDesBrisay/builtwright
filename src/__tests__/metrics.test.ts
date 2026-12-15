import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectLabels, renderStats, sinceOf, summarize } from "../cli/stats.js";
import {
  type Attrs,
  EVENTS_FILE,
  errorSummary,
  HOME_ENV,
  metricsDir,
  metricsState,
  projectAttrs,
  readSpans,
  setEnabled,
  Usage,
  writeSpans,
} from "../metrics.js";
import type { FlowReport, FlowResult } from "../report/types.js";

const flow = (
  title: string,
  outcome: FlowResult["outcome"],
  durationMs: number,
  extra: Partial<FlowResult> = {},
) =>
  ({
    flowId: title.split(" ")[0],
    title,
    tags: [],
    outcome,
    status: outcome === "unexpected" ? "failed" : "passed",
    notes: [],
    durationMs,
    steps: [],
    ...extra,
  }) as FlowResult;

const report = (flows: FlowResult[]): FlowReport => ({
  startedAt: new Date().toISOString(),
  baseURL: "http://localhost:3000",
  status: flows.some((f) => f.outcome === "unexpected") ? "failed" : "passed",
  durationMs: flows.reduce((sum, f) => sum + f.durationMs, 0),
  setupFailures: [],
  flows,
});

let home: string;
const saved = { ...process.env };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "builtwright-metrics-"));
  process.env[HOME_ENV] = home;
  delete process.env.CI;
  delete process.env.DO_NOT_TRACK;
  delete process.env.BUILTWRIGHT_METRICS;
});
afterEach(() => {
  process.env = { ...saved };
});

describe("metricsState", () => {
  it("is on by default, and off in CI, with DO_NOT_TRACK or BUILTWRIGHT_METRICS=0", () => {
    expect(metricsState({}).on).toBe(true);
    expect(metricsState({ CI: "true" }).on).toBe(false);
    expect(metricsState({ CI: "true", BUILTWRIGHT_METRICS: "1" }).on).toBe(true);
    expect(metricsState({ DO_NOT_TRACK: "1" }).on).toBe(false);
    expect(metricsState({ BUILTWRIGHT_METRICS: "off" }).on).toBe(false);
  });

  it("remembers `stats off` in the user's config", () => {
    setEnabled(false);
    expect(metricsState({})).toEqual({ on: false, why: "turned off with `builtwright stats off`" });
    expect(metricsState({ BUILTWRIGHT_METRICS: "1" }).on).toBe(true);
    setEnabled(true);
    expect(metricsState({}).on).toBe(true);
  });
});

describe("spans", () => {
  it("records the command with its results and one span per test", () => {
    const usage = new Usage("run");
    usage.set({ "run.mode": "affected" });
    usage.report = report([
      flow("home [user]", "expected", 1200),
      flow("home/cart [user]", "flaky", 3400, { retries: 1, checkpoint: "home" }),
    ]);
    const [command, ...tests] = usage.spans(usage.startedAt + 5000);
    expect(command).toMatchObject({
      schema: 1,
      kind: "command",
      name: "builtwright run",
      parent_id: null,
      duration_s: 5,
      attrs: {
        "builtwright.command": "run",
        "run.mode": "affected",
        "tests.total": 2,
        "tests.passed": 1,
        "tests.flaky": 1,
        "tests.retries": 1,
        "tests.from_checkpoint": 1,
      },
    });
    expect(tests).toHaveLength(2);
    expect(tests[1]).toMatchObject({
      kind: "test",
      trace_id: command?.trace_id,
      parent_id: command?.span_id,
      name: "home/cart [user]",
      duration_s: 3.4,
      attrs: { "test.outcome": "flaky", "test.retries": 1, "test.checkpoint": "home" },
    });
  });

  it("appends to the log in the user's home and reads it back, skipping bad lines", () => {
    const first = writeSpans(new Usage("status").spans());
    expect(first).toBe(join(home, "metrics", EVENTS_FILE));
    expect(writeSpans(new Usage("check").spans())).toBeUndefined();
    writeFileSync(join(metricsDir(), "events-old.jsonl"), "not json\n");
    expect(readSpans().map((span) => span.name)).toEqual(["builtwright status", "builtwright check"]);
    expect(
      readFileSync(first as string, "utf8")
        .trim()
        .split("\n"),
    ).toHaveLength(2);
  });

  it("names the project after its package", () => {
    const root = mkdtempSync(join(tmpdir(), "builtwright-project-"));
    writeFileSync(join(root, "package.json"), '{ "name": "shop" }');
    const attrs = projectAttrs(root);
    expect(attrs["project.name"]).toBe("shop");
    expect(attrs["project.id"]).toMatch(/^[0-9a-f]{12}$/);
    expect(projectAttrs(root)["project.id"]).toBe(attrs["project.id"]);
  });
});

describe("stats", () => {
  function command(name: string, project: string, attrs: Record<string, unknown>, tests: FlowResult[] = []) {
    const usage = new Usage(name);
    usage.set({
      "project.id": project,
      "project.name": project,
      "builtwright.exit_code": 0,
      ...(attrs as Attrs),
    });
    if (tests.length) usage.report = report(tests);
    return usage.spans(usage.startedAt + 10_000);
  }

  const spans = [
    ...command(
      "run",
      "shop",
      { "run.mode": "affected", "selection.all": false, "selection.total": 20, "selection.selected": 4 },
      [flow("home [user]", "expected", 1000), flow("home/cart [user]", "flaky", 9000, { retries: 2 })],
    ),
    ...command("run", "shop", {
      "run.mode": "affected",
      "run.nothing_to_run": true,
      "selection.all": false,
      "selection.total": 20,
      "selection.selected": 0,
    }),
    ...command("run", "blog", { "run.mode": "all", "builtwright.exit_code": 1 }, [
      flow("post [admin]", "unexpected", 2000),
    ]),
    ...command("check", "blog", {
      "builtwright.exit_code": 1,
      "check.problems": 2,
      "builtwright.flags": ["--hook"],
    }),
    ...command("run", "blog", {
      "builtwright.exit_code": 1,
      "builtwright.error": "user",
      "builtwright.error_message": 'No flow "x"',
    }),
  ];

  it("sums up commands, affected-only selection, tests and projects", () => {
    const s = summarize(spans);
    expect(s.commands).toBe(5);
    expect(s.byCommand[0]).toMatchObject({ command: "run", count: 4, failed: 2 });
    expect(s.runs.affected).toMatchObject({
      runs: 2,
      nothingToRun: 1,
      picked: 1,
      avgTotal: 20,
      avgSelected: 4,
    });
    expect(s.runs.total).toBe(3);
    expect(s.runs.tests).toMatchObject({ total: 3, passed: 1, failed: 1, flaky: 1, retries: 2 });
    expect(s.flakiest[0]).toMatchObject({ title: "home/cart [user]", flaky: 1, retries: 2 });
    expect(s.failing[0]).toMatchObject({ title: "post [admin]", project: "blog", failed: 1 });
    expect(s.slowest[0]?.title).toBe("home/cart [user]");
    expect(s.check).toMatchObject({ runs: 1, failed: 1, hooks: 1, problems: 2 });
    expect(s.errors[0]).toMatchObject({ message: 'run: No flow "x"', kind: "user", count: 1 });
    expect(s.projects.map((p) => p.name).sort()).toEqual(["blog", "shop"]);
  });

  it("tells apart projects that share a name by their folders", () => {
    const labels = projectLabels([
      { id: "a", name: "musish", root: "/u/repos/musish" },
      { id: "b", name: "musish", root: "/u/repos/studio/worktrees/musish" },
      { id: "c", name: "atlas", root: "/u/repos/studio/worktrees/project-atlas" },
      { id: "d", name: "atlas", root: "/u/qwen/run4/candidate" },
      { id: "e", name: "shop", root: "/u/shop" },
    ]);
    expect([...labels.values()]).toEqual([
      "musish (repos/musish)",
      "musish (worktrees/musish)",
      "atlas (project-atlas)",
      "atlas (candidate)",
      "shop",
    ]);
  });

  it("filters by project and time", () => {
    expect(summarize(spans, { project: "shop" }).commands).toBe(2);
    expect(summarize(spans, { since: Date.now() / 1000 + 60 }).commands).toBe(0);
    expect(sinceOf("2d", 1_000_000_000_000)).toBe((1_000_000_000_000 - 2 * 86_400_000) / 1000);
    expect(sinceOf("2026-01-01")).toBe(Date.parse("2026-01-01") / 1000);
    expect(() => sinceOf("soon")).toThrow(/--since/);
  });

  it("prints a readable report", () => {
    const text = renderStats(summarize(spans), "~/.builtwright/metrics");
    expect(text).toContain("BuiltWright usage: 5 commands in 2 projects");
    expect(text).toContain("affected-only: 2 runs. 1 had nothing to run");
    expect(text).toContain("Flaky tests");
    expect(text).toContain("home/cart [user]");
    expect(text).toContain('run: No flow "x"');
    expect(renderStats(summarize([]), "here")).toBe("No usage recorded yet in here.\n");
  });
});

describe("errorSummary", () => {
  it("keeps a one-line message as it is", () => {
    expect(errorSummary('No flow "x" in flows/.\nDid you mean "y"?')).toBe('No flow "x" in flows/.');
  });
  it("adds the reason when the first line only leads into it", () => {
    const message = [
      "Couldn't run the flows against origin/main:",
      "",
      "  Running 2 tests using 1 worker",
      "  Error: Timed out waiting 120000ms from config.webServer.",
    ].join("\n");
    expect(errorSummary(message)).toBe(
      "Couldn't run the flows against origin/main: Error: Timed out waiting 120000ms from config.webServer.",
    );
    expect(errorSummary("Couldn't load the flows:\n\nflows/a.flow.ts: Unexpected token")).toBe(
      "Couldn't load the flows: flows/a.flow.ts: Unexpected token",
    );
  });
});
