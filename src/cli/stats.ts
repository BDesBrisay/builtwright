import { existsSync } from "node:fs";
import { join } from "node:path";
import { EVENTS_FILE, metricsDir, metricsState, readSpans, type Span, setEnabled } from "../metrics.js";
import { UserError } from "./project.js";

/** `builtwright stats`: what the local usage log says about BuiltWright across every project. */

export type StatsOptions = { action?: string; since?: string; project?: string; json: boolean };

type Row = { count: number; failed: number; durations: number[] };

const num = (value: unknown) => (typeof value === "number" ? value : 0);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] ?? 0;
}
const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

/** `7d`, `12h`, `2w` or a date, as epoch seconds. */
export function sinceOf(text: string, now = Date.now()): number {
  const relative = /^(\d+(?:\.\d+)?)\s*([hdw])$/i.exec(text.trim());
  if (relative) {
    const hours = { h: 1, d: 24, w: 24 * 7 }[(relative[2] ?? "d").toLowerCase() as "h" | "d" | "w"];
    return (now - Number(relative[1]) * hours * 3600_000) / 1000;
  }
  const date = Date.parse(text);
  if (Number.isNaN(date)) throw new UserError(`--since takes a duration like 7d, 12h or 2w, or a date.`);
  return date / 1000;
}

export function summarize(all: readonly Span[], options: { since?: number; project?: string } = {}) {
  const commandOf = new Map<string, Span>();
  for (const span of all) if (span.kind === "command") commandOf.set(span.trace_id, span);
  const keep = (command: Span | undefined) =>
    !!command &&
    (options.since === undefined || command.start >= options.since) &&
    (!options.project ||
      command.attrs["project.name"] === options.project ||
      command.attrs["project.id"] === options.project ||
      command.attrs["project.root"] === options.project);
  const commands = [...commandOf.values()].filter(keep);
  const tests = all.filter((span) => span.kind === "test" && keep(commandOf.get(span.trace_id)));

  const byCommand = new Map<string, Row>();
  const byVersion = new Map<string, Row & { tests: number; testFailures: number }>();
  const byAgent = new Map<string, number>();
  const errors = new Map<string, { kind: string; count: number; last: number }>();
  const projects = new Map<
    string,
    {
      id: string;
      name: string;
      root: string;
      commands: number;
      runs: number;
      runsPassed: number;
      runSeconds: number[];
      tests: number;
      last: number;
    }
  >();
  for (const span of commands) {
    const a = span.attrs;
    const name = String(a["builtwright.command"] ?? span.name);
    const failed = num(a["builtwright.exit_code"]) !== 0;
    const row = byCommand.get(name) ?? { count: 0, failed: 0, durations: [] };
    row.count++;
    row.failed += failed ? 1 : 0;
    row.durations.push(span.duration_s);
    byCommand.set(name, row);

    const version = String(a["builtwright.version"] ?? "unknown");
    const v = byVersion.get(version) ?? { count: 0, failed: 0, durations: [], tests: 0, testFailures: 0 };
    v.count++;
    v.failed += failed ? 1 : 0;
    if (name === "run") {
      v.durations.push(span.duration_s);
      v.tests += num(a["tests.total"]);
      v.testFailures += num(a["tests.failed"]);
    }
    byVersion.set(version, v);

    const agent = str(a["env.agent"]) ?? (a["host.ci"] ? "ci" : a["env.tty"] ? "terminal" : "other");
    byAgent.set(agent, (byAgent.get(agent) ?? 0) + 1);

    const kind = str(a["builtwright.error"]);
    if (kind) {
      const key = `${name}: ${str(a["builtwright.error_message"]) ?? "(no message)"}`;
      const e = errors.get(key) ?? { kind, count: 0, last: 0 };
      e.count++;
      e.last = Math.max(e.last, span.start);
      errors.set(key, e);
    }

    const id = String(a["project.id"] ?? "unknown");
    const p = projects.get(id) ?? {
      id,
      name: String(a["project.name"] ?? id),
      root: String(a["project.root"] ?? ""),
      commands: 0,
      runs: 0,
      runsPassed: 0,
      runSeconds: [],
      tests: 0,
      last: 0,
    };
    p.commands++;
    p.last = Math.max(p.last, span.start);
    if (name === "run" && !a["run.nothing_to_run"] && a["tests.total"] !== undefined) {
      p.runs++;
      p.runsPassed += failed ? 0 : 1;
      p.runSeconds.push(span.duration_s);
      p.tests += num(a["tests.total"]);
    }
    projects.set(id, p);
  }

  // A run that stopped on a user error, such as an unknown flow, never ran anything.
  const runs = commands.filter(
    (span) => span.attrs["builtwright.command"] === "run" && span.attrs["builtwright.error"] !== "user",
  );
  const modes = new Map<string, number>();
  for (const span of runs) {
    const mode = String(span.attrs["run.mode"] ?? "unknown");
    modes.set(mode, (modes.get(mode) ?? 0) + 1);
  }
  const affected = runs.filter((span) => span.attrs["run.mode"] === "affected");
  const picked = affected.filter(
    (span) =>
      span.attrs["selection.all"] === false &&
      span.attrs["selection.total"] !== undefined &&
      !span.attrs["run.nothing_to_run"],
  );
  const allReasons = new Map<string, number>();
  for (const span of affected) {
    const reason = str(span.attrs["selection.reason"]);
    if (reason) allReasons.set(reason, (allReasons.get(reason) ?? 0) + 1);
  }
  const sum = (key: string) => runs.reduce((total, span) => total + num(span.attrs[key]), 0);
  const apps = new Map<string, number>();
  for (const span of runs) {
    const app = str(span.attrs["run.app"]);
    if (app) apps.set(app, (apps.get(app) ?? 0) + 1);
  }

  const labels = projectLabels([...projects.values()]);
  const perTest = new Map<
    string,
    {
      project: string;
      flow: string;
      title: string;
      runs: number;
      failed: number;
      flaky: number;
      retries: number;
      durations: number[];
    }
  >();
  for (const span of tests) {
    const command = commandOf.get(span.trace_id);
    const project = labels.get(String(command?.attrs["project.id"] ?? "unknown")) ?? "unknown";
    const key = `${command?.attrs["project.id"]}\u0000${span.name}`;
    const t = perTest.get(key) ?? {
      project,
      flow: String(span.attrs["test.flow"] ?? ""),
      title: span.name,
      runs: 0,
      failed: 0,
      flaky: 0,
      retries: 0,
      durations: [],
    };
    const outcome = span.attrs["test.outcome"];
    if (outcome === "skipped") continue;
    t.runs++;
    t.failed += outcome === "unexpected" ? 1 : 0;
    t.flaky += outcome === "flaky" ? 1 : 0;
    t.retries += num(span.attrs["test.retries"]);
    t.durations.push(span.duration_s);
    perTest.set(key, t);
  }
  const testRows = [...perTest.values()].map((t) => ({
    project: t.project,
    flow: t.flow,
    title: t.title,
    runs: t.runs,
    failed: t.failed,
    flaky: t.flaky,
    retries: t.retries,
    avg_s: mean(t.durations),
    p95_s: quantile(t.durations, 0.95),
  }));

  const checks = commands.filter((span) => span.attrs["builtwright.command"] === "check");
  const proves = commands.filter((span) => span.attrs["builtwright.command"] === "prove");
  const sumOf = (spans: Span[], key: string) =>
    spans.reduce((total, span) => total + num(span.attrs[key]), 0);
  const starts = commands.map((span) => span.start);

  return {
    commands: commands.length,
    from: starts.length ? Math.min(...starts) : undefined,
    to: starts.length ? Math.max(...starts) : undefined,
    byCommand: [...byCommand.entries()]
      .map(([command, row]) => ({
        command,
        count: row.count,
        failed: row.failed,
        p50_s: quantile(row.durations, 0.5),
        p95_s: quantile(row.durations, 0.95),
        total_s: row.durations.reduce((a, b) => a + b, 0),
      }))
      .sort((a, b) => b.count - a.count),
    runs: {
      total: runs.length,
      modes: Object.fromEntries(modes),
      apps: Object.fromEntries(apps),
      affected: {
        runs: affected.length,
        nothingToRun: affected.filter((span) => span.attrs["run.nothing_to_run"]).length,
        ranEverything: affected.filter((span) => span.attrs["selection.all"] === true).length,
        picked: picked.length,
        avgSelected: mean(picked.map((span) => num(span.attrs["selection.selected"]))),
        avgTotal: mean(picked.map((span) => num(span.attrs["selection.total"]))),
        everythingReasons: [...allReasons.entries()].sort((a, b) => b[1] - a[1]),
      },
      tests: {
        total: sum("tests.total"),
        passed: sum("tests.passed"),
        failed: sum("tests.failed"),
        flaky: sum("tests.flaky"),
        skipped: sum("tests.skipped"),
        retries: sum("tests.retries"),
        fromCheckpoint: sum("tests.from_checkpoint"),
        setupFailures: sum("tests.setup_failures"),
      },
      p50_s: quantile(
        runs.filter((span) => !span.attrs["run.nothing_to_run"]).map((span) => span.duration_s),
        0.5,
      ),
      p95_s: quantile(
        runs.filter((span) => !span.attrs["run.nothing_to_run"]).map((span) => span.duration_s),
        0.95,
      ),
    },
    check: {
      runs: checks.length,
      failed: checks.filter((span) => num(span.attrs["builtwright.exit_code"]) !== 0).length,
      hooks: checks.filter((span) =>
        (span.attrs["builtwright.flags"] as string[] | undefined)?.includes("--hook"),
      ).length,
      problems: sumOf(checks, "check.problems"),
    },
    prove: {
      runs: proves.length,
      proved: sumOf(proves, "prove.proved"),
      passesWithoutChange: sumOf(proves, "prove.passes_without_change"),
      unchanged: sumOf(proves, "prove.unchanged"),
      expectFail: sumOf(proves, "prove.expect_fail"),
      unclear: sumOf(proves, "prove.unclear"),
    },
    projects: [...projects.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        label: labels.get(p.id) ?? p.name,
        root: p.root,
        commands: p.commands,
        runs: p.runs,
        runsPassed: p.runsPassed,
        tests: p.tests,
        p50_run_s: quantile(p.runSeconds, 0.5),
        last: p.last,
      }))
      .sort((a, b) => b.last - a.last),
    versions: [...byVersion.entries()]
      .map(([version, v]) => ({
        version,
        commands: v.count,
        failed: v.failed,
        p50_run_s: quantile(v.durations, 0.5),
        tests: v.tests,
        testFailures: v.testFailures,
      }))
      .sort((a, b) => b.commands - a.commands),
    agents: Object.fromEntries([...byAgent.entries()].sort((a, b) => b[1] - a[1])),
    slowest: [...testRows].sort((a, b) => b.avg_s - a.avg_s).slice(0, 10),
    flakiest: testRows
      .filter((t) => t.flaky || t.retries)
      .sort((a, b) => b.flaky - a.flaky || b.retries - a.retries)
      .slice(0, 10),
    failing: testRows
      .filter((t) => t.failed)
      .sort((a, b) => b.failed / b.runs - a.failed / a.runs || b.failed - a.failed)
      .slice(0, 10),
    errors: [...errors.entries()]
      .map(([message, e]) => ({ message, ...e }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}

export type Summary = ReturnType<typeof summarize>;

/**
 * A name per project for the tables. Projects that share a name, such as a checkout and its
 * worktree, get the end of their folder's path after it, as much as tells them apart.
 */
export function projectLabels(projects: readonly { id: string; name: string; root: string }[]) {
  const labels = new Map<string, string>();
  for (const p of projects) {
    const same = projects.filter((other) => other.name === p.name);
    if (same.length < 2) {
      labels.set(p.id, p.name);
      continue;
    }
    const parts = (root: string) => root.split(/[\\/]/).filter(Boolean);
    const mine = parts(p.root);
    // A folder named after the project says nothing: start one level up from it.
    let depth = mine.at(-1) === p.name ? 2 : 1;
    const tail = (root: string, n: number) => parts(root).slice(-n).join("/");
    while (
      depth < mine.length &&
      same.some((other) => other.id !== p.id && tail(other.root, depth) === tail(p.root, depth))
    )
      depth++;
    labels.set(p.id, `${p.name} (${tail(p.root, depth) || p.id})`);
  }
  return labels;
}

export const duration = (seconds: number) =>
  seconds < 1
    ? `${Math.round(seconds * 1000)}ms`
    : seconds < 60
      ? `${seconds.toFixed(1)}s`
      : seconds < 3600
        ? `${Math.floor(seconds / 60)}m${String(Math.round(seconds % 60)).padStart(2, "0")}s`
        : `${(seconds / 3600).toFixed(1)}h`;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const day = (seconds: number | undefined) =>
  seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : "";

function table(header: string[], rows: (string | number)[][]): string {
  const cells = [header, ...rows.map((row) => row.map(String))];
  const widths = header.map((_, i) => Math.max(...cells.map((row) => row[i]?.length ?? 0)));
  return cells
    .map((row) =>
      row
        .map((cell, i) => (i === 0 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0)))
        .join("  ")
        .trimEnd(),
    )
    .map((line) => `  ${line}`)
    .join("\n");
}

export function renderStats(s: Summary, where: string): string {
  if (!s.commands) return `No usage recorded yet${where ? ` in ${where}` : ""}.\n`;
  const out: string[] = [];
  out.push(
    `BuiltWright usage: ${s.commands} command${s.commands === 1 ? "" : "s"} in ${s.projects.length} project${
      s.projects.length === 1 ? "" : "s"
    }, ${day(s.from)} to ${day(s.to)}`,
  );
  out.push(
    "",
    "Commands",
    table(
      ["command", "count", "failed", "p50", "p95", "total"],
      s.byCommand.map((c) => [
        c.command,
        c.count,
        pct(c.failed, c.count),
        duration(c.p50_s),
        duration(c.p95_s),
        duration(c.total_s),
      ]),
    ),
  );

  const r = s.runs;
  if (r.total) {
    const t = r.tests;
    const a = r.affected;
    out.push("", "Runs");
    out.push(
      `  ${r.total} runs (${Object.entries(r.modes)
        .map(([mode, count]) => `${count} ${mode}`)
        .join(", ")}), p50 ${duration(r.p50_s)}, p95 ${duration(r.p95_s)}`,
    );
    out.push(
      `  tests: ${t.total} run, ${t.passed} passed, ${t.failed} failed (${pct(t.failed, t.total)}), ${t.flaky} flaky (${pct(
        t.flaky,
        t.total,
      )}), ${t.skipped} skipped, ${t.retries} retries`,
    );
    if (t.fromCheckpoint)
      out.push(`  ${t.fromCheckpoint} tests started from a checkpoint (${pct(t.fromCheckpoint, t.total)})`);
    if (t.setupFailures) out.push(`  ${t.setupFailures} setup failures`);
    if (a.runs) {
      out.push(
        `  affected-only: ${a.runs} runs. ${a.nothingToRun} had nothing to run, ${a.ranEverything} ran everything, ${a.picked} picked ${a.avgSelected.toFixed(
          1,
        )} of ${a.avgTotal.toFixed(1)} tests on average (${pct(a.avgSelected, a.avgTotal)})`,
      );
      for (const [reason, count] of a.everythingReasons.slice(0, 5))
        out.push(`    ran everything ${count}×: ${reason}`);
    }
    const apps = Object.entries(r.apps);
    if (apps.length) out.push(`  app: ${apps.map(([how, count]) => `${how} ${count}×`).join(", ")}`);
  }
  if (s.check.runs) {
    out.push(
      "",
      `Check: ${s.check.runs} runs (${s.check.hooks} from agent hooks), ${s.check.failed} failed (${pct(
        s.check.failed,
        s.check.runs,
      )}) with ${s.check.problems} problems`,
    );
  }
  if (s.prove.runs) {
    out.push(
      `Prove: ${s.prove.runs} runs. ${s.prove.proved} flows proved their change, ${s.prove.passesWithoutChange} passed without it${
        s.prove.unchanged ? ` (and ${s.prove.unchanged} more whose checks hadn't changed)` : ""
      }${s.prove.expectFail ? `, ${s.prove.expectFail} expected to fail` : ""}, ${s.prove.unclear} unclear`,
    );
  }

  out.push(
    "",
    "Projects",
    table(
      ["project", "commands", "runs", "passed", "tests", "p50 run", "last used"],
      s.projects.map((p) => [
        p.label,
        p.commands,
        p.runs,
        pct(p.runsPassed, p.runs),
        p.tests,
        p.runs ? duration(p.p50_run_s) : "–",
        day(p.last),
      ]),
    ),
  );
  if (s.versions.length > 1) {
    out.push(
      "",
      "Versions",
      table(
        ["version", "commands", "failed", "p50 run", "test failures"],
        s.versions.map((v) => [
          v.version,
          v.commands,
          pct(v.failed, v.commands),
          duration(v.p50_run_s),
          pct(v.testFailures, v.tests),
        ]),
      ),
    );
  }
  out.push(
    "",
    `Run by: ${Object.entries(s.agents)
      .map(([who, count]) => `${who} ${count}`)
      .join(", ")}`,
  );
  if (s.slowest.length) {
    out.push(
      "",
      "Slowest tests",
      table(
        ["test", "project", "runs", "avg", "p95"],
        s.slowest.map((t) => [clip(t.title, 60), t.project, t.runs, duration(t.avg_s), duration(t.p95_s)]),
      ),
    );
  }
  if (s.flakiest.length) {
    out.push(
      "",
      "Flaky tests",
      table(
        ["test", "project", "runs", "flaky", "retries"],
        s.flakiest.map((t) => [clip(t.title, 60), t.project, t.runs, t.flaky, t.retries]),
      ),
    );
  }
  if (s.failing.length) {
    out.push(
      "",
      "Failing tests",
      table(
        ["test", "project", "runs", "failed"],
        s.failing.map((t) => [
          clip(t.title, 60),
          t.project,
          t.runs,
          `${t.failed} (${pct(t.failed, t.runs)})`,
        ]),
      ),
    );
  }
  if (s.errors.length) {
    out.push(
      "",
      "Errors",
      table(
        ["error", "kind", "count", "last"],
        s.errors.map((e) => [clip(e.message, 90), e.kind, e.count, day(e.last)]),
      ),
    );
  }
  out.push("", `From ${where}. \`builtwright stats --json\` gives the numbers; the raw spans are JSONL.`);
  return `${out.join("\n")}\n`;
}

export function stats(options: StatsOptions): number {
  const dir = metricsDir();
  const file = join(dir, EVENTS_FILE);
  if (options.action === "off" || options.action === "on") {
    setEnabled(options.action === "on");
    const state = metricsState();
    console.log(
      options.action === "off"
        ? `BuiltWright stopped recording usage. What's in ${dir} stays until you delete it.`
        : state.on
          ? `BuiltWright records usage to ${file} again.`
          : `Turned on, but nothing is recorded while ${state.why}.`,
    );
    return 0;
  }
  if (options.action === "path") {
    console.log(file);
    return 0;
  }
  if (options.action) throw new UserError(`\`stats\` takes off, on or path, not "${options.action}".`);

  const summary = summarize(readSpans(dir), {
    since: options.since ? sinceOf(options.since) : undefined,
    project: options.project,
  });
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return 0;
  }
  process.stdout.write(renderStats(summary, existsSync(dir) ? dir : file));
  const state = metricsState();
  if (!state.on) console.log(`Recording is off: ${state.why}.`);
  return 0;
}
