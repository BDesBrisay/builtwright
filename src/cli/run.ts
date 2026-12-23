import { existsSync, readFileSync, realpathSync, rmSync, statSync, utimesSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ago, isUp, serverAt } from "../app.js";
import { CHECKPOINTS_ENV, CODE_ENV } from "../checkpoint.js";
import { BASE_URL_ENV, REPORT_DIR, type ResolvedSettings, SETTINGS_FILE } from "../config.js";
import { RECORD_ENV } from "../coverage.js";
import { discoverFlows, FLOW_FILE_RE, toPosix, writeIfChanged } from "../discover.js";
import { flowGrep, TAG } from "../flow.js";
import { usage } from "../metrics.js";
import { READ_ONLY_ENV } from "../register.js";
import { REPORT_JSON } from "../report/reporter.js";
import type { FlowReport } from "../report/types.js";
import {
  codeVersion,
  currentBlobs,
  prepareRecording,
  readMap,
  recordRun,
  selectAffected,
  titlesOf,
} from "./affected.js";
import { LAST_RUN_FILE, type LastRun, scopeOf } from "./check.js";
import { changesSince, git } from "./git.js";
import { matchesAny } from "./glob.js";
import { loadFlows, type Project, readSettings, shown, UserError } from "./project.js";

export type RunOptions = {
  flows: string[];
  subject?: string;
  grep?: string;
  headed: boolean;
  ui: boolean;
  readOnly: boolean;
  quick: boolean;
  /** Every test, not just the ones the changes affect. */
  all: boolean;
  baseUrl?: string;
  rest: string[];
};

/** Accepts `cart/checkout`, `flows/cart/checkout.flow.ts` or a path to the file. */
export function flowIdOf(arg: string, project: Project, settings?: ResolvedSettings): string {
  const flowsDir = settings ? toPosix(relative(process.cwd(), settings.flowsDir)) : "flows";
  let id = toPosix(arg).replace(FLOW_FILE_RE, "").replace(/\/$/, "");
  for (const prefix of [
    `${flowsDir}/`,
    `${toPosix(relative(process.cwd(), project.root))}/flows/`,
    "flows/",
  ]) {
    if (prefix !== "/" && id.startsWith(prefix)) {
      id = id.slice(prefix.length);
      break;
    }
  }
  return id.replace(/^\.\//, "");
}

/** A folder that only groups flows stands for the flows in it. Unknown ids fail before the app starts. */
function resolveFlow(id: string, settings: ResolvedSettings | undefined): string[] {
  if (!settings) return [id];
  const ids = discoverFlows(settings.flowsDir).map((flow) => flow.id);
  if (ids.includes(id)) return [id];
  const inside = ids.filter((other) => other.startsWith(`${id}/`));
  if (inside.length) return inside;
  const near = ids.filter((other) => other.split("/").at(-1) === id.split("/").at(-1));
  throw new UserError(
    `No flow "${id}" in ${shown(settings.flowsDir)}/. A flow's id is its path there without .flow.ts${
      near.length
        ? `. Did you mean ${near.join(" or ")}?`
        : `: ${ids.slice(0, 8).join(", ")}${ids.length > 8 ? ", …" : ""}`
    }`,
  );
}

/** Whether the config changed after the last run wrote down its settings. */
function configChanged(project: Project): boolean {
  const written = statSync(join(project.work, SETTINGS_FILE), { throwIfNoEntry: false });
  const config = statSync(project.configFile, { throwIfNoEntry: false });
  return !!written && !!config && config.mtimeMs > written.mtimeMs;
}

/**
 * What to say about reusing an app that's already running: whose it is, and whether it started
 * before the code it runs last changed, so a stale or foreign server doesn't pass for this one.
 */
function reusedApp(settings: ResolvedSettings): string {
  const plain = `Using the app already running at ${settings.baseURL}.`;
  const server = serverAt(settings.baseURL);
  if (!server) return `${plain} Make sure it's this project.`;
  const inside = (folder: string, parent: string) => folder === parent || folder.startsWith(parent + sep);
  const root = realpathSync(settings.root);
  if (server.cwd && !inside(server.cwd, root) && !inside(root, server.cwd)) {
    return `! The app at ${settings.baseURL} was started in ${server.cwd}, not this checkout, so the flows test that copy. Stop it (pid ${server.pid}) or give this checkout its own port, like \`url: "http://localhost:{port}"\`.`;
  }
  const where = `${plain} It started ${server.ageMs === undefined ? "earlier" : `${ago(server.ageMs)} ago`}${
    server.cwd ? " in this folder" : ""
  } (pid ${server.pid}).`;
  if (server.ageMs === undefined) return where;
  const started = Date.now() - server.ageMs;
  const newer = appFilesChangedSince(settings, started);
  if (!newer.length) return where;
  return `${where}\n! ${newer.slice(0, 3).join(", ")}${newer.length > 3 ? ` and ${newer.length - 3} more` : ""} changed after it started. Restart it, unless it reloads on its own, so the flows test the new code.`;
}

/** The app's files, as the config's coverage sees them, changed after `since` (ms), newest first. */
function appFilesChangedSince(settings: ResolvedSettings, since: number): string[] {
  const files = (git(settings.root, ["ls-files", "--cached", "--others", "--exclude-standard"]) ?? "")
    .split("\n")
    .filter(Boolean);
  const flowsDir = toPosix(relative(settings.root, settings.flowsDir));
  const { include, exclude } = settings.coverage;
  const changed: [string, number][] = [];
  for (const file of files) {
    if (file.startsWith(`${flowsDir}/`) || !matchesAny(file, include) || matchesAny(file, exclude)) continue;
    try {
      const modified = statSync(join(settings.root, file)).mtimeMs;
      if (modified > since) changed.push([file, modified]);
    } catch {
      // Deleted since git last looked.
    }
  }
  return changed.sort((a, b) => b[1] - a[1]).map(([file]) => file);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A `--grep` for exactly these test titles. */
export const titlesGrep = (titles: readonly string[]) =>
  `(?:^|\\s)(?:${titles.map(escapeRegExp).join("|")})(?:\\s|$)`;

export async function run(project: Project, options: RunOptions): Promise<number> {
  // The first run in a project, or the first since the config changed, loads the config first.
  const stale = configChanged(project);
  const last = stale ? undefined : readSettings(project);
  let before = last ?? (process.env.CI ? undefined : loadFlows(project).settings);
  // The settings may read the same as before; mark them as read since the config changed.
  if (stale && before) {
    const now = new Date();
    utimesSync(join(project.work, SETTINGS_FILE), now, now);
  }
  const external = options.baseUrl || process.env[BASE_URL_ENV];
  // What the last run saved can be another config's (`-c`), or an older version's with a
  // `--base-url` in it: before saying nothing answers, read this config again.
  if (last && !last.startsApp && !external && !process.env.CI && !(await isUp(last.baseURL)))
    before = loadFlows(project).settings;
  if (before && !before.startsApp && !external && !(await isUp(before.baseURL))) {
    throw new UserError(
      `Nothing answers at ${before.baseURL}, and the config doesn't start the app. Start it first; PRODUCT.md says how.`,
    );
  }
  const reused = !!before?.startsApp && !options.baseUrl && !process.env.CI && (await isUp(before.baseURL));
  if (reused && before) console.log(reusedApp(before));
  const flows = options.flows.flatMap((arg) => resolveFlow(flowIdOf(arg, project, before), before));

  // Locally, with no flows named, run only what the changes affect. CI runs everything, and so does
  // a run against a deployed app: local changes don't say what changed there.
  const affectedOnly =
    !process.env.CI && !external && !options.all && !flows.length && !options.grep && !options.ui;
  let grep = options.grep ?? flowGrep({ flows, subject: options.subject });
  usage?.set({
    "run.mode": options.ui
      ? "ui"
      : flows.length
        ? "named"
        : options.grep
          ? "grep"
          : affectedOnly
            ? "affected"
            : "all",
    "run.flows_named": flows.length || undefined,
    "run.quick": options.quick || undefined,
    "run.headed": options.headed || undefined,
    "run.read_only": options.readOnly || undefined,
    "run.subject": options.subject,
    "run.app": external ? "external" : reused ? "reused" : before?.startsApp ? "started" : "unknown",
  });
  const blobs = before ? currentBlobs(project.root) : undefined;
  // The tests the changes since the last run affect. A run that leaves some of them out, such as
  // one with flows named, keeps them due for the next run instead of forgetting the change.
  let due: string[] | undefined;
  let loaded: ReturnType<typeof loadFlows> | undefined;
  if (before && blobs && affectedOnly) loaded = loadFlows(project);
  else if (before && blobs && readMap(project.work)) {
    try {
      loaded = loadFlows(project);
    } catch {
      // A broken flow file: the run below reports it, as it would without a map.
    }
  }
  if (loaded && blobs) {
    const selection = selectAffected(loaded.settings, project.work, loaded.flows, blobs);
    due = selection.all ? loaded.flows.flatMap(titlesOf) : selection.titles;
    usage?.set({
      "selection.all": selection.all,
      "selection.reason": selection.all ? selection.reason : undefined,
      "selection.reasons": selection.all ? undefined : selection.reasons,
      "selection.total": selection.all ? due.length : selection.total,
      "selection.due": due.length,
    });
    if (affectedOnly && selection.all) console.log(`Running every test: ${selection.reason}.`);
    else if (affectedOnly && !selection.all) {
      const selected = selection.titles.filter(
        (title) => !options.subject || title.endsWith(` [${options.subject}]`),
      );
      usage?.set({ "selection.selected": selected.length });
      if (!selected.length) {
        usage?.set({ "run.nothing_to_run": true });
        console.log(
          `Nothing to run: no test runs the code that changed since the last run, and none failed. \`builtwright run --all\` runs all ${selection.total}.`,
        );
        const lastRun: LastRun = {
          fingerprint: scopeOf(loaded.settings, changesSince(project.root)).fingerprint,
          passed: true,
          flows: loaded.flows.map((flow) => flow.id),
          failed: [],
        };
        writeIfChanged(join(project.work, LAST_RUN_FILE), `${JSON.stringify(lastRun, null, 2)}\n`);
        recordRun(project.work, project.root, blobs, undefined, due);
        return 0;
      }
      console.log(
        `Affected: ${selected.length} of ${selection.total} tests (${selection.reasons.join("; ")}). \`--all\` runs every one.`,
      );
      grep = titlesGrep(selected);
    }
  }
  const args = ["--grep", grep];
  if (options.quick) args.push("--grep-invert", `${TAG.SLOW}(?:\\s|$)`);
  if (options.headed) args.push("--headed");
  if (options.ui) args.push("--ui");
  const env: Record<string, string> = {};
  const listing = options.rest.includes("--list");
  if (listing) return project.playwright([...args, ...options.rest], env).status ?? 1;
  if (before && blobs) {
    env[RECORD_ENV] = prepareRecording(project.work, project.root, blobs);
    env[CODE_ENV] = codeVersion(before, blobs);
    env[CHECKPOINTS_ENV] = join(project.work, "checkpoints");
  }
  if (options.readOnly) env[READ_ONLY_ENV] = "1";
  if (options.baseUrl) env[BASE_URL_ENV] = options.baseUrl;
  const reportFile = join(project.work, REPORT_DIR, REPORT_JSON);
  rmSync(reportFile, { force: true });
  const playwrightStart = Date.now();
  const result = project.playwright([...args, ...options.rest], env);
  const status = result.status ?? 1;
  usage?.set({ "playwright.exit_code": status, "playwright.wall_s": (Date.now() - playwrightStart) / 1000 });
  if (options.quick) console.log("Quick run: skipped the flows marked slow. Run them all before you merge.");

  const settings = readSettings(project);
  if (!existsSync(reportFile) || !settings || options.ui) return status;
  const report = JSON.parse(readFileSync(reportFile, "utf8")) as FlowReport;
  if (usage) usage.report = report;
  if (blobs) recordRun(project.work, project.root, blobs, report, due);
  if (!report.flows.length && (flows.length || options.subject)) {
    const asked = [...flows, ...(options.subject ? [`subject "${options.subject}"`] : [])];
    console.error(`\nNo test matches ${asked.join(" with ")}.`);
  }

  const ran = report.flows.filter((flow) => flow.outcome !== "skipped");
  const lastRun: LastRun = {
    fingerprint: scopeOf(settings, changesSince(project.root)).fingerprint,
    passed: status === 0 && report.status === "passed" && ran.length > 0,
    flows: [...new Set(ran.map((flow) => flow.flowId))],
    failed: [...new Set(ran.filter((flow) => flow.outcome === "unexpected").map((flow) => flow.title))],
  };
  writeIfChanged(join(project.work, LAST_RUN_FILE), `${JSON.stringify(lastRun, null, 2)}\n`);

  return status;
}
