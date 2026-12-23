import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { type ResolvedSettings, SETTINGS_FILE, WORK_DIR } from "../config.js";
import type { FlowMeta } from "../meta.js";
import { DUMP_ENV } from "../register.js";

export const CONFIG_NAMES = [
  "builtwright.config.ts",
  "builtwright.config.mts",
  "builtwright.config.js",
  "builtwright.config.mjs",
];

export class UserError extends Error {}

export type Project = {
  root: string;
  configFile: string;
  work: string;
  /** Runs the project's own Playwright CLI. */
  playwright(args: string[], env?: Record<string, string>, quiet?: boolean): ReturnType<typeof spawnSync>;
};

export function findProject(cwd: string, explicit?: string): Project {
  const configFile = explicit
    ? resolve(cwd, explicit)
    : CONFIG_NAMES.map((name) => join(cwd, name)).find((path) => existsSync(path));
  if (!configFile || !existsSync(configFile)) {
    throw new UserError(
      explicit
        ? `No config at ${explicit}.`
        : "No builtwright.config.ts here. Run `npx builtwright init` in your app's folder first.",
    );
  }
  const root = dirname(configFile);
  let cli: string;
  try {
    cli = createRequire(join(root, "package.json")).resolve("@playwright/test/cli");
  } catch {
    throw new UserError("Can't find @playwright/test. Install it: npm install -D @playwright/test");
  }
  let checked = false;
  return {
    root,
    configFile,
    work: join(root, WORK_DIR),
    playwright: (args, env = {}, quiet = false) => {
      if (!checked) onePlaywright(root, cli);
      checked = true;
      return spawnSync(process.execPath, [cli, "test", "-c", configFile, ...args], {
        cwd: root,
        stdio: quiet ? "pipe" : "inherit",
        encoding: "utf8",
        env: { ...colorEnv(), ...env },
      });
    },
  };
}

/** The builtwright the project's config imports. */
function installedAt(root: string): string | undefined {
  try {
    return realpathSync(createRequire(join(root, "package.json")).resolve("builtwright/package.json"));
  } catch {
    return undefined;
  }
}

/** The first version whose reporter API has what the report reads (`TestResult.annotations`). */
export const MIN_PLAYWRIGHT = "1.52";

/** Whether a version comes before a `major.minor`. */
export function olderThan(version: string, minimum: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  const [minMajor = 0, minMinor = 0] = minimum.split(".").map(Number);
  return major < minMajor || (major === minMajor && minor < minMinor);
}

/**
 * The flows run in the project's Playwright, and builtwright's own code imports Playwright too.
 * When the two resolve to different copies (builtwright linked or installed from a folder),
 * Playwright refuses to run with an error that doesn't say why, so say it here.
 */
function onePlaywright(root: string, cli: string) {
  const find = (from: string) => {
    try {
      const pkg = realpathSync(createRequire(from).resolve("playwright/package.json"));
      return { dir: dirname(pkg), version: JSON.parse(readFileSync(pkg, "utf8")).version as string };
    } catch {
      return undefined;
    }
  };
  const project = find(cli);
  // The config imports the project's builtwright, which in an old checkout `prove` made is not this one.
  const own = find(installedAt(root) ?? import.meta.url);
  if (project && olderThan(project.version, MIN_PLAYWRIGHT)) {
    throw new UserError(
      `builtwright needs Playwright ${MIN_PLAYWRIGHT} or later, and this project has ${project.version}. Update it: npm install -D @playwright/test@latest && npx playwright install chromium`,
    );
  }
  if (!project || !own || project.dir === own.dir) return;
  const where = (dir: string) => (shown(dir).startsWith("..") ? dir : shown(dir));
  throw new UserError(
    [
      "Two copies of Playwright are loaded, and Playwright can't run tests across two copies:",
      `  this project's: ${where(project.dir)} (${project.version})`,
      `  builtwright's:  ${where(own.dir)} (${own.version})`,
      "",
      "This happens when builtwright is linked or installed from a folder (`npm link`, a `file:` dependency).",
      "Install it from npm instead: npm install -D builtwright",
    ].join("\n"),
  );
}

/** What the config resolved to the last time it loaded. */
export const readSettings = (project: Project): ResolvedSettings | undefined => {
  const file = join(project.work, SETTINGS_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
};

/** Playwright sets FORCE_COLOR for its workers, and Node then warns about NO_COLOR in each one. */
function colorEnv(): NodeJS.ProcessEnv {
  const { NO_COLOR, ...env } = process.env;
  return NO_COLOR === undefined ? process.env : { ...env, FORCE_COLOR: "0" };
}

export type Loaded = { settings: ResolvedSettings; flows: FlowMeta[] };

/** Loads the config and every flow through Playwright, which compiles them as the tests will. */
export function loadFlows(project: Project): Loaded {
  const dump = join(project.work, "flows.json");
  rmSync(dump, { force: true });
  const result = project.playwright(
    ["--list", "--reporter=null", "--project=flows", "--pass-with-no-tests"],
    { [DUMP_ENV]: dump },
    true,
  );
  const settingsFile = join(project.work, SETTINGS_FILE);
  if (result.status !== 0 || !existsSync(settingsFile)) {
    let inGenerated = false;
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`
      .split("\n")
      .filter((line) => !/^(?:Listing tests:|Total: \d+ tests? in \d+ files?)$/.test(line.trim()))
      .filter((line) => {
        if (/^\s*at (?:flows|setup)\.spec\.ts:\d+$/.test(line)) inGenerated = true;
        else if (inGenerated && !/^\s*(?:$|>|\d+ \||\|)/.test(line)) inGenerated = false;
        return !inGenerated;
      })
      .filter((line) => !/^\s+at .*:\d+:\d+\)?$/.test(line))
      .map((line) =>
        line.replace(/^(\s*at )(\.\.?\/\S+)/, (_, at, path) => `${at}${shown(resolve(project.work, path))}`),
      )
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    throw new UserError(`Couldn't load the flows:\n\n${output || `playwright exited with ${result.status}`}`);
  }
  const settings = JSON.parse(readFileSync(settingsFile, "utf8")) as ResolvedSettings;
  const flows = existsSync(dump) ? (JSON.parse(readFileSync(dump, "utf8")) as FlowMeta[]) : [];
  return { settings, flows };
}

export const shown = (path: string) => relative(process.cwd(), path) || ".";
