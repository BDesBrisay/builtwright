import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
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
import { BEHAVIOR_FILE } from "../config.js";
import { CHECK_PREFIX, NOTE, SHOT_TYPE, slug } from "../context.js";
import { TAG } from "../flow.js";
import { ANNOTATION } from "../register.js";
import { renderMarkdown, summaryLine, verdict } from "./markdown.js";
import type { FlowReport, FlowResult, ShotResult, StepResult } from "./types.js";

export const REPORT_JSON = "report.json";
export const REPORT_MARKDOWN = "report.md";
export const SHOTS_DIR = "shots";

const clean = (text: string | undefined) =>
  text === undefined ? undefined : stripVTControlCharacters(text).trim();

/** The error without Playwright's call log: enough to see what was expected and what happened. */
export const briefError = (error: string) =>
  error
    .split(/\n\s*Call log:/)[0]!
    .split("\n")
    .slice(0, 10)
    .join("\n")
    .trim();

/** The behavior changes `proofwright check` found, in the work directory above the report. */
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

const isFinal = (test: TestCase, result: TestResult) =>
  result.status === "skipped" || result.status === test.expectedStatus || result.retry >= test.retries;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const shown = (path: string) => relative(process.cwd(), path) || path;

/**
 * Prints one line per test and the essentials of each failure, and writes `report.json`,
 * `report.md` and the screenshots they link to.
 */
export default class ProofwrightReporter implements Reporter {
  private readonly outputDir: string;
  private readonly results = new Map<string, FlowResult>();
  private readonly setupFailures = new Map<string, { title: string; error?: string }>();
  private startedAt = new Date();
  private baseURL = "";
  private shotCount = 0;
  /** Flows whose own test is in this run, so a descendant failing in one needn't repeat its error. */
  private readonly flowsInRun = new Set<string>();

  constructor(options: { outputDir: string }) {
    this.outputDir = options.outputDir;
  }

  printsToStdio(): boolean {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite): void {
    this.startedAt = new Date();
    this.baseURL = String(config.projects.at(-1)?.use?.baseURL ?? "");
    rmSync(this.outputDir, { recursive: true, force: true });
    mkdirSync(join(this.outputDir, SHOTS_DIR), { recursive: true });
    for (const test of suite.allTests()) {
      const id = flowIdOf(test.tags);
      if (id) this.flowsInRun.add(id);
    }
    const count = suite.allTests().length;
    console.log(`\nproofwright: ${count} test${count === 1 ? "" : "s"} against ${this.baseURL}\n`);
  }

  onStdOut(chunk: string | Buffer): void {
    process.stdout.write(chunk);
  }

  onStdErr(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onError(error: TestError): void {
    console.error(`\n✗ ${clean(error.message) ?? "Unknown error"}\n`);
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
    const chain = annotation(ANNOTATION.CHAIN)?.split(" ") ?? [flowId];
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
      error: clean(result.error?.message),
      steps,
    };
    this.results.set(test.id, flow);
    this.print(flow, result);
  }

  private print(flow: FlowResult, result: TestResult): void {
    const mark = { expected: "✓", unexpected: "✗", flaky: "!", skipped: "↷" }[flow.outcome];
    const plain = verdict(flow).replace(/\*\*/g, "");
    const detail = plain === "passed" ? "" : `  ${plain}`;
    console.log(`  ${mark} ${flow.title}${detail}  ${seconds(flow.durationMs)}`);
    if (flow.outcome !== "unexpected" || (flow.failedIn && this.flowsInRun.has(flow.failedIn))) return;
    const failed = deepestFailure(flow.steps);
    if (failed)
      console.log(`      at ${failed.check ? `check "${failed.title}"` : `step "${failed.title}"`}`);
    if (flow.error) console.log(indent(briefError(flow.error), 6));
    const shot = failed?.shots.at(-1) ?? flow.steps.flatMap((s) => s.shots).at(-1);
    if (shot) console.log(`      screenshot: ${shown(join(this.outputDir, shot.file))}`);
    const trace = result.attachments.find((a) => a.name === "trace")?.path;
    if (trace) console.log(`      trace: npx playwright show-trace ${shown(trace)}`);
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

  onEnd(result: FullResult): void {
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
    console.log(`\n${summaryLine(report)}`);
    console.log(`Evidence: ${shown(markdown)}`);
  }
}

const indent = (text: string, spaces: number) =>
  text
    .split("\n")
    .map((line) => (line.trim() ? `${" ".repeat(spaces)}${line}` : ""))
    .join("\n");

function deepestFailure(steps: readonly StepResult[]): StepResult | undefined {
  const failed = steps.find((step) => !step.passed);
  return failed ? (deepestFailure(failed.steps) ?? failed) : undefined;
}
