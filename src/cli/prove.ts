import { spawnSync } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { isUp, PORT_MARK, serverAt } from "../app.js";
import { REPORT_DIR } from "../config.js";
import { exactGrep } from "../flow.js";
import { usage } from "../metrics.js";
import { REPORT_JSON } from "../report/reporter.js";
import type { FlowReport, StepResult } from "../report/types.js";
import { scopeOf } from "./check.js";
import { changesSince, git, showAt } from "./git.js";
import { findProject, loadFlows, type Project, UserError } from "./project.js";

/**
 * `builtwright prove`: runs the changed flows against the app as it was before the change. A flow
 * that proves the change fails there; one that passes would have passed without it.
 */
export async function prove(project: Project, { base }: { base?: string }): Promise<number> {
  const { settings, flows } = loadFlows(project);
  const changes = changesSince(project.root, base);
  const from = changes?.base;
  if (!changes || !from)
    throw new UserError("`prove` needs a base branch to compare with. Pass --base <ref>.");
  if (!settings.startsApp)
    throw new UserError("`prove` starts the old version of the app, so the config needs `app.command`.");
  const { flowFiles } = scopeOf(settings, changes);
  const changed = flows.filter((flow) => flowFiles.includes(flow.file));
  const ids = changed.map((flow) => flow.id);
  usage?.set({ "prove.flows": ids.length });
  if (!ids.length) {
    console.log(`No flow changed since ${from.ref}, so there's nothing to prove.`);
    return 0;
  }
  if (!settings.baseURL.includes(PORT_MARK) && (await isUp(settings.baseURL))) {
    const server = serverAt(settings.baseURL);
    const whose = server ? ` (pid ${server.pid}${server.cwd ? `, started in ${server.cwd}` : ""})` : "";
    throw new UserError(
      `Something is running at ${settings.baseURL}${whose}, so \`prove\` can't start the old version there. Stop it, or give each run its own port with \`url: "${portUrl(settings.baseURL)}"\` in the config, and \`prove\` starts the old version beside it.`,
    );
  }

  // Git reports real paths; a symlinked checkout would otherwise look like it's outside the repo.
  const root = realpathSync(project.root);
  const gitRoot = realpathSync(changes.gitRoot);
  const old = join(realpathSync(mkdtempSync(join(tmpdir(), "builtwright-prove-"))), "app");
  const oldRoot = join(old, relative(gitRoot, root));
  if (git(gitRoot, ["worktree", "add", "--detach", "--quiet", old, from.sha]) === undefined) {
    throw new UserError(`Couldn't check out ${from.ref} to compare with.`);
  }
  try {
    const config = join(oldRoot, basename(project.configFile));
    const oldFlows = join(oldRoot, relative(root, realpathSync(settings.flowsDir)));
    rmSync(oldFlows, { recursive: true, force: true });
    cpSync(settings.flowsDir, oldFlows, { recursive: true });
    cpSync(project.configFile, config);
    const copy = needsOwnModules(root);
    for (const [from, to] of [
      [gitRoot, old],
      [root, oldRoot],
    ] as const) {
      const modules = join(from, "node_modules");
      if (existsSync(modules) && !existsSync(join(to, "node_modules"))) {
        if (copy) copyModules(modules, join(to, "node_modules"));
        else symlinkSync(modules, join(to, "node_modules"), "junction");
      }
    }
    if (settings.proveBuild) {
      console.log(`Building ${from.ref}: ${settings.proveBuild}`);
      const build = spawnSync(settings.proveBuild, { cwd: oldRoot, shell: true, encoding: "utf8" });
      if (build.status !== 0) {
        throw new UserError(
          `\`${settings.proveBuild}\` failed on ${from.ref}:\n\n${tail(`${build.stdout ?? ""}${build.stderr ?? ""}`)}`,
        );
      }
    }
    console.log(`Running ${ids.length} changed flow${ids.length === 1 ? "" : "s"} against ${from.ref}…\n`);
    const before = findProject(oldRoot, basename(project.configFile));
    const result = before.playwright(["--grep", exactGrep(ids), "--retries=0"], {}, true);
    const file = join(before.work, REPORT_DIR, REPORT_JSON);
    const report = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as FlowReport) : undefined;
    if (!report?.flows.length) {
      throw new UserError(
        `Couldn't run the flows against ${from.ref}:\n\n${tail(`${result.stdout}${result.stderr}`)}${
          settings.proveBuild
            ? ""
            : '\n\nIf the app needs building first, set `prove: { build: "npm run build" }` in the config.'
        }`,
      );
    }
    // What changed in each flow's own checks, so a pass can say whether it had anything to prove.
    const changedIn = new Map(
      changed.map((flow) => {
        const now = readFileSync(join(root, flow.file), "utf8");
        return [flow.id, changedChecks(showAt(root, from.sha, flow.file), now)] as const;
      }),
    );
    const counts = { proved: 0, passes: 0, unchanged: 0, expectFail: 0, unclear: 0 };
    for (const flow of report.flows) {
      const reached = flow.steps.length > 0 && !flow.failedIn;
      const checks = changedIn.get(flow.flowId) ?? [];
      if (flow.expectFail) {
        counts.expectFail++;
        console.log(`· ${flow.title} is expected to fail (${flow.expectFail}), so it can't prove a change.`);
      } else if (flow.outcome === "expected" && !checks.length) {
        counts.unchanged++;
        console.log(
          `· ${flow.title} passes without this change, but none of its checks changed, so it had nothing to prove.`,
        );
      } else if (flow.outcome === "expected") {
        counts.passes++;
        console.log(`! ${flow.title} passes without this change, so it doesn't prove it.`);
        console.log(
          `    ${checks.length === 1 ? "This new or changed check passes" : "These new or changed checks pass"} on the old app too: ${checks
            .map((title) => `"${title}"`)
            .join(", ")}. Fine if ${checks.length === 1 ? "it covers" : "they cover"} older behavior.`,
        );
      } else if (flow.outcome === "unexpected" && reached) {
        counts.proved++;
        const failed = firstFailedCheck(flow.steps);
        console.log(`✓ ${flow.title} fails without this change${failed ? `, at "${failed}"` : ""}.`);
      } else {
        counts.unclear++;
        console.log(
          `? ${flow.title} ${flow.failedIn ? `failed in \`${flow.failedIn}\`` : "didn't run"}, before its own steps.`,
        );
        const why = flow.error?.trim().split("\n")[0];
        if (why) console.log(`    ${why}`);
      }
    }
    const unclear = counts.unclear;
    usage?.set({
      "prove.proved": counts.proved,
      "prove.passes_without_change": counts.passes,
      "prove.unchanged": counts.unchanged || undefined,
      "prove.expect_fail": counts.expectFail || undefined,
    });
    usage?.set({ "prove.unclear": unclear });
    if (unclear && !settings.proveBuild) console.log(`\n${BUILD_HINT}`);
    return unclear ? 1 : 0;
  } finally {
    git(gitRoot, ["worktree", "remove", "--force", old]);
    rmSync(join(old, ".."), { recursive: true, force: true });
  }
}

/** Next.js (Turbopack) refuses packages linked from outside the folder it runs in. */
function needsOwnModules(root: string): boolean {
  try {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return "next" in { ...dependencies, ...devDependencies };
  } catch {
    return false;
  }
}

/** Shares the files' blocks where the disk can (macOS, Btrfs, XFS), so it's quick and takes no space. */
const copyModules = (from: string, to: string) =>
  cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });

const BUILD_HINT =
  'If the old version needs building before it runs, set `prove: { build: "npm run build" }` in the config.';
const tail = (text: string) => text.trim().split("\n").slice(-20).join("\n");

/** The first failed check, however deep. */
function firstFailedCheck(steps: readonly StepResult[]): string | undefined {
  for (const step of steps) {
    if (step.passed) continue;
    return firstFailedCheck(step.steps) ?? (step.check ? step.title : undefined);
  }
  return undefined;
}

/** Each `check("title", ...)` call in a flow file, by title, with its whitespace evened out. */
export function checksIn(source: string): Map<string, string> {
  const checks = new Map<string, string>();
  const call = /\bcheck\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  for (let match = call.exec(source); match; match = call.exec(source)) {
    const start = match.index;
    const end = closingParen(source, start + "check".length);
    checks.set(match[2] ?? "", source.slice(start, end + 1).replace(/\s+/g, " "));
    call.lastIndex = end + 1;
  }
  return checks;
}

/** The titles of the checks that are new in `now` or read differently than in `before`. */
export function changedChecks(before: string | undefined, now: string): string[] {
  const old = checksIn(before ?? "");
  return [...checksIn(now)].filter(([title, body]) => old.get(title) !== body).map(([title]) => title);
}

/** Where the bracket opened at `open` closes, skipping strings and comments. */
function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (char === '"' || char === "'" || char === "`") {
      for (i++; i < source.length && source[i] !== char; i++) if (source[i] === "\\") i++;
    } else if (char === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i < 0) return source.length - 1;
    } else if (char === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i);
      if (i < 0) return source.length - 1;
      i++;
    } else if (char === "(" || char === "{" || char === "[") depth++;
    else if (char === ")" || char === "}" || char === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return source.length - 1;
}

/** `url` with its port swapped for `{port}`, the way the config asks for a free one per run. */
export function portUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}:${PORT_MARK}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return `http://localhost:${PORT_MARK}`;
  }
}
