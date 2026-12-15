import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { FlowReport } from "./report/types.js";

/**
 * Local usage metrics. Each command appends one line per span to a JSONL file under
 * `~/.builtwright/metrics/`, shared by every project on the machine, so `builtwright stats` can
 * show how BuiltWright does across all of them. Nothing here touches the network.
 *
 * The lines follow the span shape of harness-lab's tracekit: `trace_id`, `span_id`, `parent_id`,
 * `name`, `kind`, `start`/`end` in epoch seconds, `duration_s` and dotted `attrs`.
 *
 * Off with `builtwright stats off`, `BUILTWRIGHT_METRICS=0` or `DO_NOT_TRACK=1`. Off in CI unless
 * `BUILTWRIGHT_METRICS=1`.
 */

export const SCHEMA = 1;
export const HOME_ENV = "BUILTWRIGHT_HOME";
export const METRICS_ENV = "BUILTWRIGHT_METRICS";
export const EVENTS_FILE = "events.jsonl";
/** A file past this size is renamed aside, and `stats` still reads it. */
const ROTATE_BYTES = 50 * 1024 * 1024;

export type Attrs = Record<string, string | number | boolean | string[] | undefined>;

export type Span = {
  schema: number;
  trace_id: string;
  span_id: string;
  parent_id: string | null;
  name: string;
  kind: "command" | "test";
  start: number;
  end: number;
  duration_s: number;
  attrs: Attrs;
};

export const homeDir = () => process.env[HOME_ENV] || join(homedir(), ".builtwright");
export const metricsDir = () => join(homeDir(), "metrics");
const configFile = () => join(homeDir(), "config.json");

type UserConfig = { metrics?: boolean };

function readUserConfig(): UserConfig {
  try {
    return JSON.parse(readFileSync(configFile(), "utf8"));
  } catch {
    return {};
  }
}

export function setEnabled(on: boolean): void {
  mkdirSync(homeDir(), { recursive: true });
  writeFileSync(configFile(), `${JSON.stringify({ ...readUserConfig(), metrics: on }, null, 2)}\n`);
}

/** Whether to record, and why, for `stats` to say. */
export function metricsState(env: NodeJS.ProcessEnv = process.env): { on: boolean; why: string } {
  const flag = env[METRICS_ENV]?.trim().toLowerCase();
  if (flag && ["0", "false", "off", "no"].includes(flag)) return { on: false, why: `${METRICS_ENV}=${flag}` };
  if (flag && ["1", "true", "on", "yes"].includes(flag)) return { on: true, why: `${METRICS_ENV}=${flag}` };
  if (env.DO_NOT_TRACK && env.DO_NOT_TRACK !== "0") return { on: false, why: "DO_NOT_TRACK is set" };
  const config = readUserConfig();
  if (config.metrics === false) return { on: false, why: "turned off with `builtwright stats off`" };
  if (env.CI) return { on: false, why: `CI is set (set ${METRICS_ENV}=1 to record there)` };
  return {
    on: true,
    why: config.metrics === true ? "turned on with `builtwright stats on`" : "on by default",
  };
}

const id = (bytes: number) => randomBytes(bytes).toString("hex");

export function projectAttrs(root: string): Attrs {
  let real = root;
  try {
    real = realpathSync(root);
  } catch {}
  let name = basename(real);
  try {
    const pkg = JSON.parse(readFileSync(join(real, "package.json"), "utf8"));
    if (typeof pkg.name === "string" && pkg.name) name = pkg.name;
  } catch {}
  return {
    "project.id": createHash("sha256").update(real).digest("hex").slice(0, 12),
    "project.name": name,
    "project.root": real,
  };
}

/** One test's span, from the run's report. */
export function testSpans(report: FlowReport, parent: { trace_id: string; span_id: string }, at: number) {
  return report.flows.map((flow): Span => {
    const duration = flow.durationMs / 1000;
    return {
      schema: SCHEMA,
      trace_id: parent.trace_id,
      span_id: id(8),
      parent_id: parent.span_id,
      name: flow.title,
      kind: "test",
      start: at - duration,
      end: at,
      duration_s: round(duration),
      attrs: {
        "test.flow": flow.flowId,
        "test.outcome": flow.outcome,
        "test.status": flow.status,
        "test.retries": flow.retries ?? 0,
        "test.subject": flow.subject,
        "test.failed_in": flow.failedIn,
        "test.checkpoint": flow.checkpoint,
        "test.steps": flow.steps.length,
        "test.slow": flow.tags.includes("@slow") || undefined,
      },
    };
  });
}

/** Counts of a run's results, for the command's span. */
export function reportAttrs(report: FlowReport): Attrs {
  const count = (outcome: string) => report.flows.filter((flow) => flow.outcome === outcome).length;
  return {
    "tests.total": report.flows.length,
    "tests.passed": count("expected"),
    "tests.failed": count("unexpected"),
    "tests.flaky": count("flaky"),
    "tests.skipped": count("skipped"),
    "tests.retries": report.flows.reduce((sum, flow) => sum + (flow.retries ?? 0), 0),
    "tests.from_checkpoint": report.flows.filter((flow) => flow.checkpoint).length,
    "tests.setup_failures": report.setupFailures.length,
    "playwright.status": report.status,
    "playwright.duration_s": round(report.durationMs / 1000),
  };
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** What one command collects while it runs. Commands add to it; the CLI writes it at the end. */
export class Usage {
  readonly trace_id = id(16);
  readonly span_id = id(8);
  readonly startedAt = Date.now();
  attrs: Attrs = {};
  report?: FlowReport;

  constructor(readonly command: string) {}

  set(attrs: Attrs): void {
    Object.assign(this.attrs, attrs);
  }

  spans(end = Date.now()): Span[] {
    const start = this.startedAt / 1000;
    const command: Span = {
      schema: SCHEMA,
      trace_id: this.trace_id,
      span_id: this.span_id,
      parent_id: null,
      name: `builtwright ${this.command}`,
      kind: "command",
      start: round(start),
      end: round(end / 1000),
      duration_s: round((end - this.startedAt) / 1000),
      attrs: { "builtwright.command": this.command, ...this.attrs },
    };
    if (this.report) Object.assign(command.attrs, reportAttrs(this.report));
    return [command, ...(this.report ? testSpans(this.report, this, end / 1000) : [])];
  }
}

/** The command running in this process, if it records. */
export let usage: Usage | undefined;

export function startUsage(command: string, attrs: Attrs): Usage | undefined {
  if (!metricsState().on) return undefined;
  usage = new Usage(command);
  usage.set(attrs);
  return usage;
}

/** Appends the spans. Never throws: metrics must not break a command. */
/**
 * An error's message as the log keeps it: its first line, and when that line only leads into
 * more ("Couldn't run the flows against main:"), the line below it that says what went wrong.
 */
export function errorSummary(message: string): string {
  const lines = message.split("\n").map((line) => line.trim());
  const first = lines[0] ?? "";
  if (!first.endsWith(":")) return first.slice(0, 200);
  const rest = lines.slice(1).filter(Boolean);
  const why = rest.find((line) => /error|failed|timed out|cannot|can't|not found|✘/i.test(line)) ?? rest[0];
  return (why ? `${first} ${why}` : first).slice(0, 200);
}

export function writeSpans(spans: Span[]): string | undefined {
  try {
    const dir = metricsDir();
    mkdirSync(dir, { recursive: true });
    const file = join(dir, EVENTS_FILE);
    const first = !existsSync(file);
    if (!first && statSync(file).size > ROTATE_BYTES) {
      renameSync(file, join(dir, `events-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`));
    }
    appendFileSync(file, spans.map((span) => `${JSON.stringify(span)}\n`).join(""));
    return first ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Every span recorded, oldest file first. Lines that don't parse are skipped. */
export function readSpans(dir = metricsDir()): Span[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((name) => /^events.*\.jsonl$/.test(name))
    .sort((a, b) => (a === EVENTS_FILE ? 1 : b === EVENTS_FILE ? -1 : a.localeCompare(b)));
  const spans: Span[] = [];
  for (const name of files) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const span = JSON.parse(line);
        if (span && typeof span === "object" && span.kind && span.attrs) spans.push(span);
      } catch {}
    }
  }
  return spans;
}
