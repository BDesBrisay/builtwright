import { readFileSync } from "node:fs";
import type { CheckResult } from "./check.js";
import type { Hook } from "./init.js";

/** What the agent reads when it tries to stop with unverified changes. */
export function agentMessage(result: CheckResult): string {
  const lines = ["proofwright: this change isn't verified yet."];
  result.problems.forEach((problem, i) => {
    lines.push(`${i + 1}. ${problem}`);
  });
  lines.push(
    "Then run `npx proofwright check` again. When it passes, include `npx proofwright report --summary` in your reply.",
  );
  return lines.join("\n");
}

function stdinJson(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/**
 * Runs `check` as an agent's stop hook. Cursor gets a follow-up message; Claude Code gets exit
 * code 2, once per stop. A crash never blocks the agent.
 */
export function runHook(hook: Hook, check: () => CheckResult): number {
  const input = stdinJson();
  if (hook === "claude" && input.stop_hook_active === true) return 0;
  let result: CheckResult;
  try {
    result = check();
  } catch (error) {
    console.error(`proofwright check failed: ${error instanceof Error ? error.message : error}`);
    if (hook === "cursor") console.log("{}");
    return 0;
  }
  if (!result.problems.length) {
    if (hook === "cursor") console.log("{}");
    return 0;
  }
  const message = agentMessage(result);
  if (hook === "cursor") {
    console.log(JSON.stringify({ followup_message: message }));
    return 0;
  }
  console.error(message);
  return 2;
}
