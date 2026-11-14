import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { BASE_URL_ENV, REPORT_DIR, type ResolvedSettings, SETTINGS_FILE } from "../config.js";
import { discoverFlows, FLOW_FILE_RE, toPosix, writeIfChanged } from "../discover.js";
import { flowGrep } from "../flow.js";
import { READ_ONLY_ENV } from "../register.js";
import { REPORT_JSON } from "../report/reporter.js";
import type { FlowReport } from "../report/types.js";
import { LAST_RUN_FILE, type LastRun, scopeOf } from "./check.js";
import { changesSince } from "./git.js";
import { isUp } from "./init.js";
import { type Project, shown, UserError } from "./project.js";

export type RunOptions = {
  flows: string[];
  subject?: string;
  grep?: string;
  headed: boolean;
  ui: boolean;
  readOnly: boolean;
  baseUrl?: string;
  rest: string[];
};

const readSettings = (project: Project): ResolvedSettings | undefined => {
  const file = join(project.work, SETTINGS_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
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

export async function run(project: Project, options: RunOptions): Promise<number> {
  const before = readSettings(project);
  const external = options.baseUrl || process.env[BASE_URL_ENV];
  if (before && !before.startsApp && !external && !(await isUp(before.baseURL))) {
    throw new UserError(
      `Nothing answers at ${before.baseURL}, and the config doesn't start the app. Start it first; PRODUCT.md says how.`,
    );
  }
  if (before?.startsApp && !options.baseUrl && !process.env.CI && (await isUp(before.baseURL))) {
    console.log(`Using the app already running at ${before.baseURL}. Make sure it's this project.`);
  }
  const flows = options.flows.flatMap((arg) => resolveFlow(flowIdOf(arg, project, before), before));
  const args = ["--grep", options.grep ?? flowGrep({ flows, subject: options.subject })];
  if (options.headed) args.push("--headed");
  if (options.ui) args.push("--ui");
  const env: Record<string, string> = {};
  if (options.readOnly) env[READ_ONLY_ENV] = "1";
  if (options.baseUrl) env[BASE_URL_ENV] = options.baseUrl;
  const reportFile = join(project.work, REPORT_DIR, REPORT_JSON);
  rmSync(reportFile, { force: true });
  const result = project.playwright([...args, ...options.rest], env);
  const status = result.status ?? 1;

  const settings = readSettings(project);
  if (!existsSync(reportFile) || !settings || options.ui) return status;
  const report = JSON.parse(readFileSync(reportFile, "utf8")) as FlowReport;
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
