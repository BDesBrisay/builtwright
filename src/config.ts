import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { devices, type PlaywrightTestConfig } from "@playwright/test";
import { type AppCopy, PORT_MARK } from "./app.js";
import { discoverFlows, entrySource, setupEntrySource, writeIfChanged } from "./discover.js";
import { READ_ONLY_ENV } from "./register.js";

export type BuiltWrightOptions = {
  /** How to start the app. Leave `command` out when something else starts it. */
  app?: {
    /** Starts the app, e.g. `npm run dev`. Reused when the app is already up. */
    command?: string;
    /**
     * Where the app answers once it's ready. Flows navigate relative to it. With `{port}` in it,
     * each worker starts its own copy of the app on a free port, so parallel flows never share
     * one. `command` and `env` can use `{port}` and `{worker}` too; `PORT` is set either way.
     */
    url: string;
    /** Seconds to wait for the app to start. Default 120. */
    timeout?: number;
    env?: Record<string, string>;
  };
  /** Where the flow tree lives. Default `flows`. */
  flowsDir?: string;
  /** A file whose `defineSetup` signs in once; every flow then starts signed in. */
  setup?: string;
  /** The product's source of truth. Its "Behavior" section is generated from the flows. */
  product?: string;
  /**
   * What `check` counts as app code: a change to these files needs a flow change too. Globs
   * relative to the project root. Default: every file except docs, tests and tooling.
   */
  coverage?: { include?: string[]; exclude?: string[] };
  /** Skip flows marked `writes: true`, e.g. when testing against shared data. */
  readOnly?: boolean;
  /** Playwright `use` options, merged over the defaults. */
  use?: PlaywrightTestConfig["use"];
  /** Any other Playwright config, merged last. Reporters here run alongside builtwright's. */
  playwright?: PlaywrightTestConfig;
  /** The project root. Default: the config file's directory. */
  root?: string;
  /** How `prove` gets the app from before the change ready. */
  prove?: {
    /**
     * Builds what git doesn't keep, in the old checkout before its flows run, e.g.
     * `npm run build`. Your `node_modules` are linked in already.
     */
    build?: string;
  };
};

/** What `defineConfig` writes for the CLI, which can't load a TypeScript config itself. */
export type ResolvedSettings = {
  root: string;
  flowsDir: string;
  product: string;
  coverage: { include: string[]; exclude: string[] };
  baseURL: string;
  /** Whether the config starts the app itself (`app.command`), whatever URL this run used. */
  startsApp: boolean;
  /** What `prove` runs in the old checkout before its flows. */
  proveBuild?: string;
};

export const WORK_DIR = ".builtwright";
export const SETTINGS_FILE = "settings.json";
const ENTRY_FILE = "flows.spec.ts";
const SETUP_ENTRY_FILE = "setup.spec.ts";
export const BEHAVIOR_FILE = "behavior.md";
/** Where `toHaveScreenshot` baselines live, under the flows directory. */
export const SCREENSHOTS_DIR = "__screenshots__";
const AUTH_FILE = "auth.json";
/** How long each test took when it last passed, in milliseconds. */
export const DURATIONS_FILE = "durations.json";
export const REPORT_DIR = "report";
export const BASE_URL_ENV = "BUILTWRIGHT_BASE_URL";

export const DEFAULT_EXCLUDE = [
  "**/*.md",
  "**/*.mdx",
  "**/*.test.*",
  "**/*.spec.*",
  "**/__tests__/**",
  "**/test/**",
  "**/tests/**",
  "**/e2e/**",
  "**/*.lock",
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "**/bun.lock*",
  "**/.*/**",
  "**/.*",
  "**/LICENSE*",
  "**/docs/**",
  "builtwright.config.*",
  "playwright.config.*",
];

const REPORTER = fileURLToPath(new URL("./report/reporter.js", import.meta.url));
const OWN_DIR = dirname(fileURLToPath(import.meta.url));

/** The directory of the file that called `defineConfig`, from the stack. */
function callerDir(): string | undefined {
  const stack = new Error().stack ?? "";
  for (const match of stack.matchAll(/(?:\(|at )((?:file:\/\/)?(?:\/|[A-Za-z]:[\\/])[^():\n]+):\d+:\d+/g)) {
    const raw = match[1]!;
    const file = raw.startsWith("file://") ? fileURLToPath(raw) : raw;
    if (!file.startsWith(OWN_DIR) && !file.includes("node_modules") && existsSync(file)) {
      return dirname(file);
    }
  }
  return undefined;
}

/** Below this a test's place in the queue doesn't matter. */
const SLOW_MS = 10_000;

/** The tests that were slow when they last passed, slowest first. */
function slowestIn(file: string): string[] {
  if (!existsSync(file)) return [];
  const durations = Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, number>);
  return durations
    .filter(([, ms]) => ms >= SLOW_MS)
    .sort((a, b) => b[1] - a[1])
    .map(([title]) => title);
}

const fileMatch = (name: string) =>
  new RegExp(`(?:^|[\\\\/])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/**
 * A Playwright config for the flow tree: it starts the app, signs in once when `setup` is set,
 * runs every flow under `flowsDir`, and writes the evidence report.
 */
export function defineConfig(options: BuiltWrightOptions = {}): PlaywrightTestConfig {
  const root = resolve(options.root ?? callerDir() ?? process.cwd());
  const at = (path: string) => (isAbsolute(path) ? path : join(root, path));
  const work = join(root, WORK_DIR);
  const flowsDir = at(options.flowsDir ?? "flows");
  const setup = options.setup ? at(options.setup) : undefined;
  const externalUrl = process.env[BASE_URL_ENV];
  const baseURL = externalUrl ?? options.app?.url ?? "http://localhost:3000";
  const command = externalUrl ? undefined : options.app?.command;

  if (setup && !existsSync(setup)) throw new Error(`The config's setup file ${setup} doesn't exist`);
  if (!externalUrl && !command && baseURL.includes(PORT_MARK)) {
    throw new Error(
      `app.url has ${PORT_MARK}, so each worker starts its own app, but app.command is missing`,
    );
  }
  const copy: AppCopy | undefined =
    command && options.app && baseURL.includes(PORT_MARK)
      ? {
          command,
          url: baseURL,
          timeout: (options.app.timeout ?? 120) * 1000,
          env: options.app.env ?? {},
          root,
          logDir: work,
        }
      : undefined;
  /** Signs in once for every worker. Copies of the app don't share a session, so each signs in itself. */
  const setupProject = copy ? undefined : setup;

  writeIfChanged(
    join(work, ENTRY_FILE),
    entrySource({
      flows: discoverFlows(flowsDir),
      entryDir: work,
      root,
      slowest: slowestIn(join(work, DURATIONS_FILE)),
      ...(copy ? { copies: { setup } } : {}),
    }),
  );
  if (setupProject) {
    writeIfChanged(
      join(work, SETUP_ENTRY_FILE),
      setupEntrySource({ setup: setupProject, entryDir: work, root }),
    );
  }
  const settings: ResolvedSettings = {
    root,
    flowsDir,
    product: at(options.product ?? "PRODUCT.md"),
    coverage: {
      include: options.coverage?.include ?? ["**"],
      exclude: [...DEFAULT_EXCLUDE, ...(options.coverage?.exclude ?? [])],
    },
    // What the config says, not this run's `--base-url`: the next run reads these before the config.
    baseURL: options.app?.url ?? "http://localhost:3000",
    startsApp: !!options.app?.command,
    ...(options.prove?.build ? { proveBuild: options.prove.build } : {}),
  };
  writeIfChanged(join(work, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);

  const ci = !!process.env.CI;
  const { use: extraUse, projects: _, reporter: extraReporter, ...extra } = options.playwright ?? {};
  const extraReporters =
    typeof extraReporter === "string" ? [[extraReporter] as const] : (extraReporter ?? []);
  return {
    testDir: work,
    outputDir: join(work, "test-results"),
    // Baselines for `toHaveScreenshot` sit with the flows, so they're committed: CI compares against
    // them, and `prove` takes them to the old version of the app.
    snapshotPathTemplate: join(flowsDir, SCREENSHOTS_DIR, "{testName}", "{arg}{-snapshotSuffix}{ext}"),
    fullyParallel: true,
    forbidOnly: ci,
    retries: ci ? 1 : 0,
    timeout: 60_000,
    expect: { timeout: 10_000 },
    reporter: [[REPORTER, { outputDir: join(work, REPORT_DIR) }], ...extraReporters],
    use: {
      ...devices["Desktop Chrome"],
      ...(copy ? {} : { baseURL }),
      viewport: { width: 1280, height: 800 },
      trace: "retain-on-failure",
      ...options.use,
      ...extraUse,
    },
    ...(command && options.app && !copy
      ? {
          webServer: {
            command,
            url: options.app.url,
            cwd: root,
            reuseExistingServer: !ci,
            timeout: (options.app.timeout ?? 120) * 1000,
            ...(options.app.env ? { env: options.app.env } : {}),
          },
        }
      : {}),
    projects: [
      ...(setupProject
        ? [
            {
              name: "setup",
              testDir: work,
              testMatch: fileMatch(SETUP_ENTRY_FILE),
              metadata: { authFile: join(work, AUTH_FILE) },
            },
          ]
        : []),
      {
        name: "flows",
        testDir: work,
        testMatch: fileMatch(ENTRY_FILE),
        dependencies: setupProject ? ["setup"] : [],
        metadata: {
          readOnly: options.readOnly === true || process.env[READ_ONLY_ENV] === "1",
          ...(copy ? { app: copy } : {}),
        },
        use: setupProject ? { storageState: join(work, AUTH_FILE) } : {},
      },
    ],
    ...extra,
  };
}
