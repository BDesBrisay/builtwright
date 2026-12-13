import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { isUp, PORT_MARK } from "../app.js";
import { REPORT_DIR } from "../config.js";
import { exactGrep } from "../flow.js";
import { usage } from "../metrics.js";
import { REPORT_JSON } from "../report/reporter.js";
import type { FlowReport } from "../report/types.js";
import { scopeOf } from "./check.js";
import { changesSince, git } from "./git.js";
import { findProject, loadFlows, type Project, UserError } from "./project.js";

/**
 * `builtwright prove`: runs the changed flows against the app as it was before the change. A flow
 * that proves the change fails there; one that passes would have passed without it.
 */
export async function prove(project: Project, { base }: { base?: string }): Promise<number> {
  const { settings, flows } = loadFlows(project);
  const changes = changesSince(project.root, base);
  if (!changes?.base) throw new UserError("`prove` needs a base branch to compare with. Pass --base <ref>.");
  if (!settings.startsApp)
    throw new UserError("`prove` starts the old version of the app, so the config needs `app.command`.");
  const { flowFiles } = scopeOf(settings, changes);
  const ids = flows.filter((flow) => flowFiles.includes(flow.file)).map((flow) => flow.id);
  usage?.set({ "prove.flows": ids.length });
  if (!ids.length) {
    console.log(`No flow changed since ${changes.base.ref}, so there's nothing to prove.`);
    return 0;
  }
  if (!settings.baseURL.includes(PORT_MARK) && (await isUp(settings.baseURL))) {
    throw new UserError(
      `Something is running at ${settings.baseURL}. Stop it, so \`prove\` can start the old version there.`,
    );
  }

  // Git reports real paths; a symlinked checkout would otherwise look like it's outside the repo.
  const root = realpathSync(project.root);
  const gitRoot = realpathSync(changes.gitRoot);
  const old = join(realpathSync(mkdtempSync(join(tmpdir(), "builtwright-prove-"))), "app");
  const oldRoot = join(old, relative(gitRoot, root));
  if (git(gitRoot, ["worktree", "add", "--detach", "--quiet", old, changes.base.sha]) === undefined) {
    throw new UserError(`Couldn't check out ${changes.base.ref} to compare with.`);
  }
  try {
    const config = join(oldRoot, basename(project.configFile));
    const oldFlows = join(oldRoot, relative(root, realpathSync(settings.flowsDir)));
    rmSync(oldFlows, { recursive: true, force: true });
    cpSync(settings.flowsDir, oldFlows, { recursive: true });
    cpSync(project.configFile, config);
    for (const [from, to] of [
      [gitRoot, old],
      [root, oldRoot],
    ] as const) {
      const modules = join(from, "node_modules");
      if (existsSync(modules) && !existsSync(join(to, "node_modules"))) {
        symlinkSync(modules, join(to, "node_modules"), "junction");
      }
    }
    if (settings.proveBuild) {
      console.log(`Building ${changes.base.ref}: ${settings.proveBuild}`);
      const build = spawnSync(settings.proveBuild, { cwd: oldRoot, shell: true, encoding: "utf8" });
      if (build.status !== 0) {
        throw new UserError(
          `\`${settings.proveBuild}\` failed on ${changes.base.ref}:\n\n${tail(`${build.stdout ?? ""}${build.stderr ?? ""}`)}`,
        );
      }
    }
    console.log(
      `Running ${ids.length} changed flow${ids.length === 1 ? "" : "s"} against ${changes.base.ref}…\n`,
    );
    const before = findProject(oldRoot, basename(project.configFile));
    const result = before.playwright(["--grep", exactGrep(ids), "--retries=0"], {}, true);
    const file = join(before.work, REPORT_DIR, REPORT_JSON);
    const report = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as FlowReport) : undefined;
    if (!report?.flows.length) {
      throw new UserError(
        `Couldn't run the flows against ${changes.base.ref}:\n\n${tail(`${result.stdout}${result.stderr}`)}${
          settings.proveBuild
            ? ""
            : '\n\nIf the app needs building first, set `prove: { build: "npm run build" }` in the config.'
        }`,
      );
    }
    let unclear = 0;
    usage?.set({
      "prove.proved": report.flows.filter(
        (f) => f.outcome === "unexpected" && f.steps.length > 0 && !f.failedIn,
      ).length,
      "prove.passes_without_change": report.flows.filter((f) => f.outcome === "expected").length,
    });
    for (const flow of report.flows) {
      const reached = flow.steps.length > 0 && !flow.failedIn;
      if (flow.outcome === "expected") {
        console.log(
          `! ${flow.title} passes without this change, so it doesn't prove it. Fine if it covers older behavior.`,
        );
      } else if (flow.outcome === "unexpected" && reached)
        console.log(`✓ ${flow.title} fails without this change.`);
      else {
        unclear++;
        console.log(
          `? ${flow.title} ${flow.failedIn ? `failed in \`${flow.failedIn}\`` : "didn't run"}, before its own steps.`,
        );
        const why = flow.error?.trim().split("\n")[0];
        if (why) console.log(`    ${why}`);
      }
    }
    usage?.set({ "prove.unclear": unclear });
    if (unclear && !settings.proveBuild) console.log(`\n${BUILD_HINT}`);
    return unclear ? 1 : 0;
  } finally {
    git(gitRoot, ["worktree", "remove", "--force", old]);
    rmSync(join(old, ".."), { recursive: true, force: true });
  }
}

const BUILD_HINT =
  'If the old version needs building before it runs, set `prove: { build: "npm run build" }` in the config.';
const tail = (text: string) => text.trim().split("\n").slice(-20).join("\n");
