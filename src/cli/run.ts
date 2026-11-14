import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { BASE_URL_ENV, REPORT_DIR, type ResolvedSettings, SETTINGS_FILE } from "../config.js";
import { FLOW_FILE_RE, toPosix, writeIfChanged } from "../discover.js";
import { flowGrep } from "../flow.js";
import { READ_ONLY_ENV } from "../register.js";
import { REPORT_JSON } from "../report/reporter.js";
import type { FlowReport } from "../report/types.js";
import { LAST_RUN_FILE, type LastRun, scopeOf } from "./check.js";
import { changesSince } from "./git.js";
import { isUp } from "./init.js";
import { type Project, shown } from "./project.js";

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

export async function run(project: Project, options: RunOptions): Promise<number> {
  const before = readSettings(project);
  if (before?.startsApp && !options.baseUrl && !process.env.CI && (await isUp(before.baseURL))) {
    console.log(`Using the app already running at ${before.baseURL}. Make sure it's this project.`);
  }
  const flows = options.flows.map((arg) => flowIdOf(arg, project, before));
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
  if (!report.flows.length && flows.length) {
    console.error(
      `\nNo flow matches ${flows.join(", ")}. A flow's id is its path under ${shown(settings.flowsDir)}/ without .flow.ts.`,
    );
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
