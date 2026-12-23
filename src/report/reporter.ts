import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";
import { BEHAVIOR_FILE, DURATIONS_FILE } from "../config.js";
import { CHECK_PREFIX, NOTE, SHOT_TYPE, slug } from "../context.js";
import { TAG } from "../flow.js";
import { ANNOTATION } from "../register.js";
import {
  briefError,
  deepestFailure,
  renderMarkdown,
  seconds,
  summaryLine,
  verdict,
  where,
} from "./markdown.js";
import type { FlowReport, FlowResult, ShotResult, StepResult } from "./types.js";

export const REPORT_JSON = "report.json";
const REPORT_MARKDOWN = "report.md";
const SHOTS_DIR = "shots";

const clean = (text: string | undefined) =>
  text === undefined ? undefined : stripVTControlCharacters(text).trim();

/** The behavior changes `builtwright check` found, in the work directory above the report. */
export function behaviorNear(reportDir: string): string | undefined {
  const file = join(dirname(reportDir), BEHAVIOR_FILE);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** The deepest `@flow:` tag is the test's own flow. */
const flowIdOf = (tags: readonly string[]) =>
  tags
    .filter((tag) => tag.startsWith(TAG.FLOW))
    .map((tag) => tag.slice(TAG.FLOW.length))
    .sort((a, b) => b.split("/").length - a.split("/").length)[0];

/** A flow slower than this should be left out of quick runs. */
const SUGGEST_SLOW_MS = 20_000;

/** An `expect`, or waiting for something to happen: either fails when the claim isn't true. */
const asserts = (step: TestStep): boolean =>
  step.category === "expect" || /\bwait(?!.*timeout)/i.test(step.title) || step.steps.some(asserts);

const checksWithoutAssertions = (steps: readonly TestStep[]): string[] =>
  steps.flatMap((step) =>
    step.title.startsWith(CHECK_PREFIX)
      ? step.error || step.steps.some(asserts)
        ? []
        : [step.title.slice(CHECK_PREFIX.length)]
      : checksWithoutAssertions(step.steps),
  );

const isFinal = (test: TestCase, result: TestResult) =>
  result.status === "skipped" || result.status === test.expectedStatus || result.retry >= test.retries;

const shown = (path: string) => relative(process.cwd(), path) || path;

const OWN_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/** Where in the user's files an error was thrown, such as the flow that called `defineFlow` wrong. */
function userFrame(stack: string | undefined): string | undefined {
  for (const match of stack?.matchAll(/((?:file:\/\/)?(?:\/|[A-Za-z]:[\\/])[^():\n]+):(\d+):\d+/g) ?? []) {
    const file = match[1]!.startsWith("file://") ? fileURLToPath(match[1]!) : match[1]!;
    if (!file.startsWith(OWN_DIR) && !/[\\/](?:node_modules|\.builtwright)[\\/]/.test(file)) {
      return `${shown(file)}:${match[2]}`;
    }
  }
  return undefined;
}

/**
 * Prints one line per test and the essentials of each failure, and writes `report.json`,
 * `report.md` and the screenshots they link to.
 */
export default class BuiltWrightReporter implements Reporter {
  private readonly outputDir: string;
  private readonly results = new Map<string, FlowResult>();
  private readonly setupFailures = new Map<string, { title: string; error?: string }>();
  private startedAt = new Date();
  private baseURL = "";
  private shotCount = 0;
  private errorCount = 0;
  /** The config's own app server, when Playwright starts one at a fixed URL. */
  private webServer?: { command: string; url?: string };
  private readonly warnings = new Set<string>();
  /** Flows whose own test is in this run, so a descendant failing in one needn't repeat its error. */
  private readonly flowsInRun = new Set<string>();

  /** `--list` runs nothing, so it says what would run and leaves the last run's evidence alone. */
  private readonly listing = process.argv.includes("--list");

  constructor(options: { outputDir: string }) {
    this.outputDir = options.outputDir;
  }

  printsToStdio(): boolean {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite): void {
    if (this.listing) {
      const titles = suite.allTests().map((test) => test.title);
      for (const title of titles) console.log(`  ${title}`);
      console.log(`\n${titles.length} test${titles.length === 1 ? "" : "s"}`);
      return;
    }
    this.startedAt = new Date();
    const server = config.webServer;
    if (server?.command)
      this.webServer = { command: server.command, ...(server.url ? { url: server.url } : {}) };
    const project = config.projects.at(-1);
    this.baseURL = project?.metadata.app
      ? "a copy of the app per worker"
      : String(project?.use?.baseURL ?? "");
    rmSync(this.outputDir, { recursive: true, force: true });
    mkdirSync(join(this.outputDir, SHOTS_DIR), { recursive: true });
    for (const test of suite.allTests()) {
      const id = flowIdOf(test.tags);
      if (id) this.flowsInRun.add(id);
    }
    const count = suite.allTests().length;
    console.log(`\nbuiltwright: ${count} test${count === 1 ? "" : "s"} against ${this.baseURL}\n`);
  }

  onStdOut(chunk: string | Buffer): void {
    process.stdout.write(chunk);
  }

  onStdErr(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onError(error: TestError): void {
    const message = clean(error.message) ?? "Unknown error";
    if (this.errorCount++ && /No tests found/.test(message)) return;
    const at = userFrame(clean(error.stack));
    console.error(`\n✗ ${message}${at && !message.includes(at) ? `\n  at ${at}` : ""}\n`);
    const timedOut = /Timed out waiting (\d+)ms from config\.webServer/.exec(message);
    if (timedOut && this.webServer?.url)
      console.error(`${notAnswering(this.webServer, Number(timedOut[1]))}\n`);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (!isFinal(test, result)) return;
    const flowId = flowIdOf(test.tags);
    if (!flowId) {
      const failed = test.outcome() === "unexpected";
      console.log(`  ${failed ? "✗" : "✓"} ${test.title}  ${seconds(result.duration)}`);
      if (failed) {
        const error = clean(result.error?.message);
        this.setupFailures.set(test.id, { title: test.title, error });
        if (error) console.log(indent(briefError(error), 6));
      }
      return;
    }
    const annotation = (type: string) => test.annotations.find((note) => note.type === type)?.description;
    const fullChain = annotation(ANNOTATION.CHAIN)?.split(" ") ?? [flowId];
    // A test that started from a checkpoint has one step for it, then the flows after it.
    const restored = result.annotations.find((note) => note.type === ANNOTATION.RESTORED)?.description;
    const chain = restored ? fullChain.slice(Math.max(0, fullChain.indexOf(restored))) : fullChain;
    const steps = result.steps
      .filter((step) => step.category === "test.step")
      .map((step, i, all) => this.step(step, i === all.length - 1 && i === chain.length - 1));
    const failedAt = steps.findIndex((step) => !step.passed);
    const flow: FlowResult = {
      flowId,
      title: test.title,
      file: annotation(ANNOTATION.FILE),
      subject: test.tags.find((tag) => tag.startsWith(TAG.SUBJECT))?.slice(TAG.SUBJECT.length),
      tags: test.tags,
      outcome: test.outcome(),
      status: result.status,
      expectFail: annotation(ANNOTATION.EXPECT_FAIL),
      skipReason: annotation("skip"),
      ...(failedAt >= 0 && chain[failedAt] !== flowId ? { failedIn: chain[failedAt] } : {}),
      notes: [...new Set(result.annotations.filter((n) => n.type === NOTE).map((n) => n.description ?? ""))],
      durationMs: result.duration,
      ...(result.retry ? { retries: result.retry } : {}),
      ...(restored ? { checkpoint: restored } : {}),
      error: clean(result.error?.message),
      steps,
    };
    this.results.set(test.id, flow);
    for (const check of checksWithoutAssertions(result.steps)) {
      this.warnings.add(`The check "${check}" passed without asserting anything, so it proves nothing.`);
    }
    const ownMs = failedAt < 0 ? (steps.at(-1)?.durationMs ?? 0) : 0;
    if (ownMs >= SUGGEST_SLOW_MS && !test.tags.includes(TAG.SLOW)) {
      this.warnings.add(
        `${flow.file} took ${seconds(ownMs)}. Add \`slow: true\` to it so \`run --quick\` skips it.`,
      );
    }
    this.print(flow, result);
  }

  private print(flow: FlowResult, result: TestResult): void {
    const mark = { expected: "✓", unexpected: "✗", flaky: "!", skipped: "↷" }[flow.outcome];
    const plain = verdict(flow).replace(/\*\*/g, "");
    const detail = plain === "passed" ? "" : `  ${plain}`;
    console.log(`  ${mark} ${flow.title}${detail}  ${seconds(flow.durationMs)}`);
    if (flow.outcome !== "unexpected" || (flow.failedIn && this.flowsInRun.has(flow.failedIn))) return;
    const failed = deepestFailure(flow.steps);
    if (failed) console.log(`      at ${where(failed)}`);
    if (flow.error) console.log(indent(briefError(flow.error), 6));
    const shot = failed?.shots.at(-1) ?? flow.steps.flatMap((s) => s.shots).at(-1);
    if (shot) console.log(`      screenshot: ${shown(join(this.outputDir, shot.file))}`);
    const trace = result.attachments.find((a) => a.name === "trace")?.path;
    if (trace && existsSync(trace)) console.log(`      trace: npx playwright show-trace ${shown(trace)}`);
  }

  /** Keeps the screenshots of the test's own flow and of failed steps; ancestors' are noise. */
  private step(step: TestStep, own: boolean): StepResult {
    const shots: ShotResult[] = [];
    const attachments = [
      ...step.attachments,
      ...step.steps.filter((child) => child.category === "test.attach").flatMap((child) => child.attachments),
    ];
    for (const attachment of own || step.error ? attachments : []) {
      if (attachment.contentType !== SHOT_TYPE || !attachment.path || !existsSync(attachment.path)) continue;
      const file = `${SHOTS_DIR}/${String(++this.shotCount).padStart(3, "0")}-${slug(attachment.name)}${extname(attachment.path)}`;
      copyFileSync(attachment.path, join(this.outputDir, file));
      shots.push({ caption: attachment.name, file });
    }
    const check = step.title.startsWith(CHECK_PREFIX);
    return {
      title: check ? step.title.slice(CHECK_PREFIX.length) : step.title,
      check,
      passed: !step.error,
      durationMs: step.duration,
      error: clean(step.error?.message),
      shots,
      steps: step.steps
        .filter((child) => child.category === "test.step")
        .map((child) => this.step(child, own)),
    };
  }

  /** The next run starts the slowest tests first. */
  private saveDurations(): void {
    const file = join(dirname(this.outputDir), DURATIONS_FILE);
    const known = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    for (const flow of this.results.values()) {
      if (flow.outcome === "expected" && flow.status !== "skipped") known[flow.title] = flow.durationMs;
    }
    writeFileSync(file, `${JSON.stringify(known, null, 2)}\n`);
  }

  onEnd(result: FullResult): void {
    if (this.listing) return;
    const report: FlowReport = {
      startedAt: this.startedAt.toISOString(),
      baseURL: this.baseURL,
      status: result.status,
      durationMs: result.duration,
      setupFailures: [...this.setupFailures.values()],
      flows: [...this.results.values()].sort((a, b) => (a.title < b.title ? -1 : 1)),
    };
    writeFileSync(join(this.outputDir, REPORT_JSON), `${JSON.stringify(report, null, 2)}\n`);
    const markdown = join(this.outputDir, REPORT_MARKDOWN);
    writeFileSync(markdown, renderMarkdown(report, { behavior: behaviorNear(this.outputDir) }));
    if (!this.results.size && this.errorCount) {
      console.log("No flows ran. Fix the error above.");
      return;
    }
    this.saveDurations();
    for (const warning of this.warnings) console.log(`\n! ${warning}`);
    console.log(`\n${summaryLine(report)}`);
    console.log(`Evidence: ${shown(markdown)}`);
  }
}

/** Why a started app may never answer at its URL, and what to change. */
export function notAnswering({ command, url }: { command: string; url?: string }, ms: number): string {
  let port = "";
  try {
    const parsed = new URL(url ?? "");
    port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  } catch {}
  return `\`${command}\` ran, but nothing answered at ${url} within ${ms / 1000}s. If it starts on another port (a dev server's own default, like Vite's 5173), make it use ${port}: in the command (\`vite --port ${port} --strictPort\`, \`next dev -p ${port}\`) or as \`PORT\` in \`app.env\`. Or set \`app.url\` to where it starts, or give it longer with \`app.timeout\` (seconds).`;
}

const indent = (text: string, spaces: number) =>
  text
    .split("\n")
    .map((line) => (line.trim() ? `${" ".repeat(spaces)}${line}` : ""))
    .join("\n");
