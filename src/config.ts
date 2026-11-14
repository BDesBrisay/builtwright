import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { devices, type PlaywrightTestConfig } from "@playwright/test";
import { discoverFlows, entrySource, setupEntrySource, writeIfChanged } from "./discover.js";
import { READ_ONLY_ENV } from "./register.js";

export type ProofwrightOptions = {
  /** How to start the app. Leave `command` out when something else starts it. */
  app?: {
    /** Starts the app, e.g. `npm run dev`. Reused when the app is already up. */
    command?: string;
    /** Where the app answers once it's ready. Flows navigate relative to it. */
    url: string;
    /** Seconds to wait for the app to start. Default 120. */
    timeout?: number;
    env?: Record<string, string>;
  };
  /** Where the flow tree lives. Default `flows`. */
  flowsDir?: string;
  /** A file that signs in once with `setup()`; every flow starts signed in. */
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
  /** Any other Playwright config, merged last. Reporters here run alongside proofwright's. */
  playwright?: PlaywrightTestConfig;
  /** The project root. Default: the config file's directory. */
  root?: string;
};

/** What `defineConfig` writes for the CLI, which can't load a TypeScript config itself. */
export type ResolvedSettings = {
  root: string;
  flowsDir: string;
  product: string;
  setup?: string;
  coverage: { include: string[]; exclude: string[] };
  baseURL: string;
  /** Whether the config starts the app itself (`app.command`, and no external URL). */
  startsApp: boolean;
};

export const WORK_DIR = ".proofwright";
export const SETTINGS_FILE = "settings.json";
export const ENTRY_FILE = "flows.spec.ts";
export const SETUP_ENTRY_FILE = "setup.spec.ts";
export const BEHAVIOR_FILE = "behavior.md";
export const AUTH_FILE = "auth.json";
export const REPORT_DIR = "report";
export const BASE_URL_ENV = "PROOFWRIGHT_BASE_URL";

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
  "proofwright.config.*",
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

const fileMatch = (name: string) =>
  new RegExp(`(?:^|[\\\\/])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/**
 * A Playwright config for the flow tree: it starts the app, signs in once when `setup` is set,
 * runs every flow under `flowsDir`, and writes the evidence report.
 */
export function defineConfig(options: ProofwrightOptions = {}): PlaywrightTestConfig {
  const root = resolve(options.root ?? callerDir() ?? process.cwd());
  const at = (path: string) => (isAbsolute(path) ? path : join(root, path));
  const work = join(root, WORK_DIR);
  const flowsDir = at(options.flowsDir ?? "flows");
  const setup = options.setup ? at(options.setup) : undefined;
  const externalUrl = process.env[BASE_URL_ENV];
  const baseURL = externalUrl ?? options.app?.url ?? "http://localhost:3000";

  writeIfChanged(
    join(work, ENTRY_FILE),
    entrySource({ flows: discoverFlows(flowsDir), entryDir: work, root }),
  );
  if (setup) {
    if (!existsSync(setup)) throw new Error(`The config's setup file ${setup} doesn't exist`);
    writeIfChanged(join(work, SETUP_ENTRY_FILE), setupEntrySource({ setup, entryDir: work, root }));
  }
  const settings: ResolvedSettings = {
    root,
    flowsDir,
    product: at(options.product ?? "PRODUCT.md"),
    ...(setup ? { setup } : {}),
    coverage: {
      include: options.coverage?.include ?? ["**"],
      exclude: [...DEFAULT_EXCLUDE, ...(options.coverage?.exclude ?? [])],
    },
    baseURL,
    startsApp: !!options.app?.command && !externalUrl,
  };
  writeIfChanged(join(work, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);

  const ci = !!process.env.CI;
  const { use: extraUse, projects: _, reporter: extraReporter, ...extra } = options.playwright ?? {};
  const extraReporters =
    typeof extraReporter === "string" ? [[extraReporter] as const] : (extraReporter ?? []);
  return {
    testDir: work,
    outputDir: join(work, "test-results"),
    fullyParallel: true,
    forbidOnly: ci,
    retries: ci ? 1 : 0,
    timeout: 60_000,
    expect: { timeout: 10_000 },
    reporter: [[REPORTER, { outputDir: join(work, REPORT_DIR) }], ...extraReporters],
    use: {
      ...devices["Desktop Chrome"],
      baseURL,
      viewport: { width: 1280, height: 800 },
      trace: "retain-on-failure",
      ...options.use,
      ...extraUse,
    },
    ...(options.app?.command && !externalUrl
      ? {
          webServer: {
            command: options.app.command,
            url: options.app.url,
            cwd: root,
            reuseExistingServer: !ci,
            timeout: (options.app.timeout ?? 120) * 1000,
            ...(options.app.env ? { env: options.app.env } : {}),
          },
        }
      : {}),
    projects: [
      ...(setup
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
        dependencies: setup ? ["setup"] : [],
        metadata: { readOnly: options.readOnly === true || process.env[READ_ONLY_ENV] === "1" },
        use: setup ? { storageState: join(work, AUTH_FILE) } : {},
      },
    ],
    ...extra,
  };
}
