import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type {
  FullConfig,
  FullResult,
  Reporter,
  TestCase,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";
import { BEHAVIOR_FILE } from "../config.js";
import { CHECK_PREFIX, NOTE, SHOT_TYPE, slug } from "../context.js";
import { TAG } from "../flow.js";
import { ANNOTATION } from "../register.js";
import { renderMarkdown } from "./markdown.js";
import type { FlowReport, FlowResult, ShotResult, StepResult } from "./types.js";

export const REPORT_JSON = "report.json";
export const REPORT_MARKDOWN = "report.md";
export const SHOTS_DIR = "shots";

const clean = (text: string | undefined) =>
  text === undefined ? undefined : stripVTControlCharacters(text).trim();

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

/** Writes `report.json`, `report.md` and the screenshots they link to. */
export default class ProofwrightReporter implements Reporter {
  private readonly outputDir: string;
  private readonly results = new Map<string, FlowResult>();
  private readonly setupFailures = new Map<string, { title: string; error?: string }>();
  private startedAt = new Date();
  private baseURL = "";
  private shotCount = 0;

  constructor(options: { outputDir: string }) {
    this.outputDir = options.outputDir;
  }

  printsToStdio(): boolean {
    return false;
  }

  onBegin(config: FullConfig): void {
    this.startedAt = new Date();
    this.baseURL = String(config.projects.at(-1)?.use?.baseURL ?? "");
    rmSync(this.outputDir, { recursive: true, force: true });
    mkdirSync(join(this.outputDir, SHOTS_DIR), { recursive: true });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const flowId = flowIdOf(test.tags);
    if (!flowId) {
      if (test.outcome() === "unexpected") {
        this.setupFailures.set(test.id, { title: test.title, error: clean(result.error?.message) });
      } else this.setupFailures.delete(test.id);
      return;
    }
    const annotation = (type: string) => test.annotations.find((note) => note.type === type)?.description;
    this.results.set(test.id, {
      flowId,
      title: test.title,
      file: annotation(ANNOTATION.FILE),
      subject: test.tags.find((tag) => tag.startsWith(TAG.SUBJECT))?.slice(TAG.SUBJECT.length),
      tags: test.tags,
      outcome: test.outcome(),
      status: result.status,
      expectFail: annotation(ANNOTATION.EXPECT_FAIL),
      skipReason: annotation("skip"),
      notes: [...new Set(result.annotations.filter((n) => n.type === NOTE).map((n) => n.description ?? ""))],
      durationMs: result.duration,
      error: clean(result.error?.message),
      steps: result.steps
        .filter((step) => step.category === "test.step")
        .map((step, i, steps) => this.step(step, i === steps.length - 1)),
    });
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
    writeFileSync(
      join(this.outputDir, REPORT_MARKDOWN),
      renderMarkdown(report, { behavior: behaviorNear(this.outputDir) }),
    );
  }
}
