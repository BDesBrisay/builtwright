import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { BEHAVIOR_FILE, type ResolvedSettings } from "../config.js";
import { toPosix, writeIfChanged } from "../discover.js";
import type { FlowMeta } from "../meta.js";
import { behaviorChanges, extractSpec, parseSpec, renderSpec, sameSpec, upsertSpec } from "../spec.js";
import { type Changes, changesSince, fingerprint, showAt } from "./git.js";
import { matchesAny } from "./glob.js";
import { loadFlows, type Project, readSettings, UserError } from "./project.js";
import { flowTypeErrors } from "./typecheck.js";

export const LAST_RUN_FILE = "last-run.json";
const NO_FLOW_ENV = "BUILTWRIGHT_NO_FLOW";
const NO_FLOW_RE = /^no-flow:\s*(.+)$/im;
export const TODO_MARK = "<!-- TODO";

/** One file per entry. The log is on once the folder exists; `init` makes it. */
export const WORKLOG_DIR = "worklog";

export type LastRun = { fingerprint: string; passed: boolean; flows: string[]; failed: string[] };

/** The app files and flow files this change touches, as `check` and `run` both see them. */
export function scopeOf(settings: ResolvedSettings, changes: Changes | undefined) {
  const flowsDir = toPosix(relative(settings.root, settings.flowsDir));
  const product = toPosix(relative(settings.root, settings.product));
  const files = changes?.files ?? [];
  const flowFiles = files.filter((file) => file.startsWith(`${flowsDir}/`));
  const { include, exclude } = settings.coverage;
  /** Files outside the project count only through patterns that reach out, like `../server/**`. */
  const outward = include.filter((pattern) => pattern.startsWith("../"));
  const appFiles = files.filter(
    (file) =>
      !file.startsWith(`${flowsDir}/`) &&
      file !== product &&
      matchesAny(file, file.startsWith("../") ? outward : include) &&
      !matchesAny(file.replace(/^(\.\.\/)+/, ""), exclude),
  );
  return {
    flowsDir,
    product,
    flowFiles,
    appFiles,
    logFiles: files.filter((file) => file.startsWith(`${WORKLOG_DIR}/`)),
    fingerprint: fingerprint(settings.root, [...appFiles, ...flowFiles]),
  };
}

/** Why the last run doesn't cover these changes, or undefined when it does. */
export function unverified(
  project: Project,
  scope: ReturnType<typeof scopeOf>,
  changedFlows: readonly string[] = [],
): string | undefined {
  const file = join(project.work, LAST_RUN_FILE);
  const last = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as LastRun) : undefined;
  if (!last) return "These changes haven't been through a flow run yet.";
  if (!last.flows.length) return "The last flow run didn't run any flows.";
  if (!last.passed) return `The last flow run failed${last.failed?.length ? `: ${list(last.failed)}` : ""}.`;
  if (last.fingerprint !== scope.fingerprint) return "The code changed after the last flow run.";
  const missing = changedFlows.filter((id) => !last.flows.includes(id));
  return missing.length ? `The last flow run didn't include ${list(missing)}.` : undefined;
}

/**
 * What `report` says when the app or flow files changed after the run it prints, so evidence from
 * before a change isn't passed off as proof of it. Undefined when the run still matches the code.
 */
export function staleEvidence(project: Project): string | undefined {
  const settings = readSettings(project);
  const file = join(project.work, LAST_RUN_FILE);
  if (!settings || !existsSync(file)) return undefined;
  const last = JSON.parse(readFileSync(file, "utf8")) as LastRun;
  if (last.fingerprint === scopeOf(settings, changesSince(project.root)).fingerprint) return undefined;
  return "The code changed after this run, so this evidence may not cover it. Run `npx builtwright run` again first.";
}

/** Sibling flows that do and assert exactly the same thing, under different names. */
export function copies(flows: readonly FlowMeta[]): FlowMeta[][] {
  const groups = new Map<string, FlowMeta[]>();
  for (const flow of flows.filter((flow) => flow.checks.length)) {
    const key = JSON.stringify([flow.parent, flow.subjects, flow.body]);
    groups.set(key, [...(groups.get(key) ?? []), flow]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

export type CheckResult = {
  /** Each one fails the check. */
  problems: string[];
  warnings: string[];
  notes: string[];
  /** How intended behavior changed since the base. */
  behavior: string[];
  /** The branch the change is measured from. */
  base?: string;
  /** A `builtwright run` that would verify this change. */
  runCommand: string;
  /** The last flow run passed and covers the app and flow changes since the base. */
  covered?: boolean;
};

const list = (files: readonly string[], max = 4) =>
  files.length <= max ? files.join(", ") : `${files.slice(0, max).join(", ")} and ${files.length - max} more`;

/** Running a flow runs its subtree, so the command names only the changed flows no other one covers. */
export function runCommandFor(changed: readonly string[], flows: readonly FlowMeta[]): string {
  const covered = (id: string, by: string) => id === by || id.startsWith(`${by}/`);
  const subtrees = changed.filter((id) => !changed.some((other) => other !== id && covered(id, other)));
  const everything = flows.every((flow) => subtrees.some((id) => covered(flow.id, id)));
  return `npx builtwright run${subtrees.length && !everything ? ` ${subtrees.join(" ")}` : ""}`;
}

export function check(
  project: Project,
  { base, ci, requireRun }: { base?: string; ci: boolean; requireRun: boolean },
): CheckResult {
  const result: CheckResult = {
    problems: [],
    warnings: [],
    notes: [],
    behavior: [],
    runCommand: "npx builtwright run",
  };
  let loaded: ReturnType<typeof loadFlows>;
  try {
    loaded = loadFlows(project);
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    result.problems.push(error.message);
    return result;
  }
  const { settings, flows } = loaded;
  const changes = changesSince(project.root, base);
  const scope = scopeOf(settings, changes);
  const productName = scope.product;

  const spec = renderSpec(flows);
  const product = existsSync(settings.product) ? readFileSync(settings.product, "utf8") : undefined;
  if (product === undefined || !sameSpec(extractSpec(product), spec)) {
    if (ci) {
      result.problems.push(
        `The Behavior section of ${productName} is out of date. Run \`npx builtwright check\` locally and commit ${productName}.`,
      );
    } else {
      writeFileSync(settings.product, upsertSpec(product ?? "# Product\n", spec));
      result.notes.push(
        `Updated the Behavior section of ${productName} from the flows. Commit it with your change.`,
      );
    }
  }
  if (product?.includes(TODO_MARK)) {
    result.warnings.push(
      `${productName} still has TODO sections. Fill them in: agents rely on it to understand and run the product.`,
    );
  }
  for (const flow of flows) {
    if (flow.dynamicChecks) {
      result.warnings.push(
        `${flow.file} names ${flow.dynamicChecks} check(...) with code, like \`\${name} works\`. Give each check a plain string name so ${productName} can list it.`,
      );
    } else if (!flow.checks.length) {
      result.warnings.push(`${flow.file} has no check(...). It only proves its steps don't throw.`);
    }
  }

  for (const group of copies(flows)) {
    result.warnings.push(
      `${list(group.map((flow) => flow.file))} do exactly the same thing under different names, so some claim what they don't check. Make each assert what its own name says, or merge them.`,
    );
  }

  const typeErrors = flowTypeErrors(settings.root, project.work, settings.flowsDir) ?? [];
  if (typeErrors.length) {
    result.warnings.push(
      `The flows have type errors. Playwright runs them anyway, but fix them:\n${typeErrors
        .slice(0, 5)
        .map((error) => `    ${error}`)
        .join("\n")}${typeErrors.length > 5 ? `\n    and ${typeErrors.length - 5} more` : ""}`,
    );
  }

  const changedFlows = flows.filter((flow) => scope.flowFiles.includes(flow.file)).map((flow) => flow.id);
  result.runCommand = runCommandFor(changedFlows, flows);

  if (!changes) {
    result.notes.push("Not a git checkout, so the coverage check was skipped.");
    return result;
  }
  if (!changes.base) result.notes.push("No base branch found; compared with the last commit.");

  const reason = changes.messages.match(NO_FLOW_RE)?.[1]?.trim() ?? process.env[NO_FLOW_ENV];
  if (scope.appFiles.length && !scope.flowFiles.length) {
    if (reason) result.notes.push(`No flow changed: ${reason}`);
    else {
      result.problems.push(
        [
          `App code changed (${list(scope.appFiles)}) but no flow under ${scope.flowsDir}/ did.`,
          `Add or update the flow that proves this behavior; ${scope.flowsDir}/AGENTS.md says how.`,
          "If no user-visible behavior changed, say why with a `No-Flow: <reason>` line in a commit message.",
        ].join(" "),
      );
    }
  }
  if (existsSync(join(settings.root, WORKLOG_DIR))) {
    if (scope.appFiles.length && !scope.logFiles.length && !reason) {
      result.problems.push(
        `App code changed but the work log didn't. Run \`npx builtwright log "<what you did>"\` and fill in the file it makes, so the next agent can pick this up.`,
      );
    }
    for (const file of scope.logFiles) {
      const path = join(settings.root, file);
      if (existsSync(path) && readFileSync(path, "utf8").includes(TODO_MARK)) {
        result.problems.push(`${file} still has its TODO. Say what changed and what's left.`);
      }
    }
  }

  if (changes.base) {
    result.base = changes.base.ref;
    const before = parseSpec(extractSpec(showAt(project.root, changes.base.sha, productName) ?? ""));
    result.behavior = behaviorChanges(before, parseSpec(spec));
  }
  const behaviorFile = join(project.work, BEHAVIOR_FILE);
  if (result.behavior.length) {
    writeIfChanged(
      behaviorFile,
      `### Behavior changes since \`${result.base}\`\n\n${result.behavior.join("\n")}\n`,
    );
  } else rmSync(behaviorFile, { force: true });

  if (scope.appFiles.length || scope.flowFiles.length) {
    const why = unverified(project, scope, changedFlows);
    result.covered = !why;
    if (why && requireRun) {
      result.problems.push(
        `${why} Run \`${result.runCommand}\` and fix what fails. Don't weaken a check to make it pass.`,
      );
    }
  }
  return result;
}
