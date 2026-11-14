import type { FlowReport, FlowResult, StepResult } from "./types.js";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const excerpt = (error: string) => error.split("\n").slice(0, 12).join("\n");
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function verdict(flow: FlowResult): string {
  if (flow.outcome === "skipped") return `skipped${flow.skipReason ? `: ${flow.skipReason}` : ""}`;
  if (flow.outcome === "flaky") return "passed on retry (flaky)";
  if (flow.expectFail) {
    if (flow.outcome === "expected") return `failed as expected: ${flow.expectFail}`;
    return flow.status === "passed"
      ? "**passed, but was expected to fail.** Does the subject still show the bug?"
      : "**failed before reaching its own steps**, so the expected failure proves nothing";
  }
  if (flow.outcome === "expected") return "passed";
  return flow.failedIn ? `**failed in \`${flow.failedIn}\`**, before its own steps ran` : "**failed**";
}

const checksOf = (steps: readonly StepResult[]): StepResult[] =>
  steps.flatMap((step) => [...(step.check ? [step] : []), ...checksOf(step.steps)]);

function stepLines(step: StepResult, depth: number, imageBase: string): string[] {
  const pad = "  ".repeat(depth);
  const label = step.check
    ? `${step.passed ? "✓" : "✗"} ${step.title}`
    : `**${step.title}** (${seconds(step.durationMs)})${step.passed ? "" : " ✗"}`;
  const lines = [`${pad}- ${label}`];
  for (const shot of step.shots) {
    lines.push("", `${pad}  ![${shot.caption.replace(/[[\]]/g, "")}](${imageBase}${shot.file})`);
  }
  for (const child of step.steps) lines.push(...stepLines(child, depth + 1, imageBase));
  return lines;
}

export const summaryOf = (report: FlowReport) => {
  const count = (predicate: (flow: FlowResult) => boolean) => report.flows.filter(predicate).length;
  return {
    passed: count((f) => f.outcome === "expected" && !f.expectFail),
    expectedFailures: count((f) => f.outcome === "expected" && !!f.expectFail),
    failed: count((f) => f.outcome === "unexpected"),
    flaky: count((f) => f.outcome === "flaky"),
    skipped: count((f) => f.outcome === "skipped"),
  };
};

/** "5 passed · 1 failed as expected against http://localhost:3000 in 4.2s" */
export function summaryLine(report: FlowReport): string {
  const s = summaryOf(report);
  const parts = [
    `${s.passed} passed`,
    s.expectedFailures && `${s.expectedFailures} failed as expected`,
    s.failed && `${s.failed} failed`,
    s.flaky && `${s.flaky} flaky`,
    s.skipped && `${s.skipped} skipped`,
  ].filter(Boolean);
  return `${parts.join(" · ")} against ${report.baseURL || "the app"} in ${seconds(report.durationMs)}`;
}

/** The test's own checks, or none when it failed in an ancestor before reaching its own step. */
const ownChecks = (flow: FlowResult) => (flow.failedIn ? undefined : checksOf(flow.steps.slice(-1)));

/**
 * The evidence for a PR: a summary table, then one collapsible section per test with each step,
 * check and screenshot. `imageBase` prefixes screenshot paths, e.g. a URL the shots were uploaded to.
 */
export function renderMarkdown(
  report: FlowReport,
  {
    imageBase = "",
    behavior,
    brief = false,
  }: { imageBase?: string; behavior?: string; brief?: boolean } = {},
): string {
  const s = summaryOf(report);
  const icon = s.failed || report.setupFailures.length || report.status !== "passed" ? "❌" : "✅";
  const lines = ["## Flow evidence", "", `${icon} ${summaryLine(report)}`, ""];
  if (behavior?.trim()) lines.push(behavior.trim(), "");
  if (report.status !== "passed" && !s.failed) lines.push(`Run status: \`${report.status}\``, "");
  for (const failure of report.setupFailures) {
    lines.push(`**Setup failed: ${failure.title}.** The flows after it didn't run.`, "");
    if (failure.error) lines.push("```", excerpt(failure.error), "```", "");
  }
  if (report.flows.length) {
    lines.push("| Flow | Subject | Result | Checks |", "| --- | --- | --- | --- |");
    for (const flow of report.flows) {
      const checks = ownChecks(flow);
      const count = checks ? `${checks.filter((c) => c.passed).length}/${checks.length}` : "";
      lines.push(
        `| \`${flow.flowId}\` | ${flow.subject ? `\`${flow.subject}\`` : ""} | ${cell(verdict(flow))} | ${count} |`,
      );
    }
  }
  if (brief) return `${lines.join("\n")}\n`;
  for (const flow of report.flows) {
    if (flow.outcome === "skipped") continue;
    lines.push("", "<details>", `<summary><code>${flow.title}</code>: ${verdict(flow)}</summary>`, "");
    if (flow.notes.length) lines.push(`Notes: ${flow.notes.join("; ")}`, "");
    for (const step of flow.steps) lines.push(...stepLines(step, 0, imageBase));
    if (flow.error && flow.outcome !== "expected") lines.push("", "```", excerpt(flow.error), "```");
    else if (flow.error && flow.expectFail) {
      lines.push("", "What caught it:", "", "```", excerpt(flow.error), "```");
    }
    lines.push("", "</details>");
  }
  return `${lines.join("\n")}\n`;
}
