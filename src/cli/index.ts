#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { REPORT_DIR } from "../config.js";
import { type Attrs, errorSummary, projectAttrs, startUsage, usage, writeSpans } from "../metrics.js";
import { renderMarkdown } from "../report/markdown.js";
import { behaviorNear, REPORT_JSON } from "../report/reporter.js";
import type { FlowReport } from "../report/types.js";
import { check, staleEvidence } from "./check.js";
import { log, status } from "./handoff.js";
import { runHook } from "./hooks.js";
import { type Hook, init } from "./init.js";
import { findProject, shown, UserError } from "./project.js";
import { prove } from "./prove.js";
import { run } from "./run.js";
import { stats } from "./stats.js";

const USAGE = `builtwright: end-to-end flows and a living product spec, for every change.

Usage: npx builtwright <command>

  init                     Set up flows, PRODUCT.md, agent instructions and local hooks
      [--ci]               Add a GitHub Actions workflow (off by default)
      [--no-install] [--no-ci] [--hooks cursor,claude|none] [--force]
  run [flow...]            Run flows and everything under them. With none named, runs
                           the tests the changes since the last run affect (in CI: all)
      [--all]              Every test
      [--quick] [--subject name] [--grep re] [--headed] [--ui] [--read-only]
      [--base-url url] [-- playwright args]
  check                    Verify flows load, PRODUCT.md's spec is current, and app
      [--base ref] [--ci]  changes come with flow changes. Updates the spec locally.
      [--hook cursor|claude]  The base defaults to $BUILTWRIGHT_BASE, the PR's base
                           branch in CI, then origin/HEAD, main or master.
  prove                    Run the changed flows against the app from before the change,
      [--base ref]         where a flow that proves the change should fail
  status                   Print what the next agent needs: where the project stands, the
                           roadmap, recent work and what the product is
  log <what you did>       Add an entry to the work log
      [--note text]        What to say in it, instead of filling in the file
  report                   Print the last run's evidence as markdown, for a PR
      [--summary]          Just the verdict and table, for a chat reply
      [--image-base url]   Prefix screenshot links, e.g. where CI uploaded them
  stats                    Summarize this machine's BuiltWright usage across all projects,
      [--since 7d|date]    from the local log in ~/.builtwright/metrics. Nothing is sent
      [--project name]     anywhere.
      [--json]
  stats off|on|path        Stop or resume recording, or print where the log is

Options:
  -c, --config <file>      The config file (default: builtwright.config.ts)
  -h, --help
  -v, --version
`;

async function main(argv: string[]): Promise<number> {
  const dashDash = argv.indexOf("--");
  const { values, positionals } = parseArgs({
    args: dashDash < 0 ? argv : argv.slice(0, dashDash),
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c" },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
      "no-install": { type: "boolean", default: false },
      "no-ci": { type: "boolean", default: false },
      hooks: { type: "string" },
      force: { type: "boolean", default: false },
      subject: { type: "string" },
      grep: { type: "string" },
      headed: { type: "boolean", default: false },
      quick: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      note: { type: "string" },
      ui: { type: "boolean", default: false },
      "read-only": { type: "boolean", default: false },
      "base-url": { type: "string" },
      base: { type: "string" },
      ci: { type: "boolean", default: false },
      hook: { type: "string" },
      "image-base": { type: "string" },
      summary: { type: "boolean", default: false },
      since: { type: "string" },
      project: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const [command, ...targets] = positionals;
  if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
    return 0;
  }
  if (values.help || !command) {
    console.log(USAGE);
    return command || values.help ? 0 : 1;
  }

  if (command === "stats") {
    return stats({ action: targets[0], since: values.since, project: values.project, json: values.json });
  }
  startUsage(command, {
    ...baseAttrs(),
    ...projectAttrs(process.cwd()),
    "builtwright.flags": Object.entries(values)
      .filter(([name, value]) => value !== undefined && value !== false && name !== "note")
      .map(([name]) => `--${name}`),
    "builtwright.passthrough": dashDash >= 0 || undefined,
  });

  if (command === "init") {
    const hooks =
      values.hooks === undefined ? undefined : values.hooks === "none" ? [] : values.hooks.split(",");
    if (hooks?.some((hook) => hook !== "cursor" && hook !== "claude")) {
      throw new UserError("--hooks takes cursor, claude, both (cursor,claude) or none");
    }
    await init(process.cwd(), {
      install: !values["no-install"],
      ci: values.ci && !values["no-ci"],
      hooks: hooks as Hook[] | undefined,
      force: values.force,
    });
    return 0;
  }

  const project = findProject(process.cwd(), values.config);
  usage?.set(projectAttrs(project.root));

  if (command === "run") {
    return run(project, {
      flows: targets,
      subject: values.subject,
      grep: values.grep,
      headed: values.headed,
      ui: values.ui,
      readOnly: values["read-only"],
      quick: values.quick,
      all: values.all,
      baseUrl: values["base-url"],
      rest: dashDash < 0 ? [] : argv.slice(dashDash + 1),
    });
  }

  if (command === "prove") return prove(project, { base: values.base });

  if (command === "status") {
    process.stdout.write(status(project));
    return 0;
  }

  if (command === "log") {
    const file = shown(log(project.root, targets.join(" "), values.note));
    console.log(values.note ? `Wrote ${file}.` : `Fill in ${file}, and bring ROADMAP.md up to date.`);
    return 0;
  }

  if (command === "check") {
    if (values.hook) {
      if (values.hook !== "cursor" && values.hook !== "claude")
        throw new UserError("--hook takes cursor or claude");
      return runHook(values.hook, () =>
        recordCheck(check(project, { base: values.base, ci: false, requireRun: true })),
      );
    }
    const result = recordCheck(
      check(project, {
        base: values.base,
        ci: values.ci || !!process.env.CI,
        requireRun: false,
      }),
    );
    for (const note of result.notes) console.log(`• ${note}`);
    for (const warning of result.warnings) console.log(`! ${warning}`);
    if (result.behavior.length) {
      const plain = result.behavior.map((line) => line.replace(/\*\*/g, "").replace(/^ {2}- /, "    "));
      console.log(`\nBehavior changes since ${result.base}:\n${plain.join("\n")}`);
    }
    if (result.problems.length) {
      console.error(`\n${result.problems.map((problem) => `✗ ${problem}`).join("\n\n")}`);
      return 1;
    }
    console.log(
      result.covered
        ? "\n✓ builtwright check passed, and the last flow run covers this change."
        : `\n✓ builtwright check passed. Verify with \`${result.runCommand}\`.`,
    );
    return 0;
  }

  if (command === "report") {
    const dir = join(project.work, REPORT_DIR);
    const file = join(dir, REPORT_JSON);
    if (!existsSync(file)) throw new UserError("No report yet. Run `npx builtwright run` first.");
    const report = JSON.parse(readFileSync(file, "utf8")) as FlowReport;
    process.stdout.write(
      renderMarkdown(report, {
        imageBase: values["image-base"],
        behavior: behaviorNear(dir),
        brief: values.summary,
        stale: staleEvidence(project),
      }),
    );
    return 0;
  }

  throw new UserError(`Unknown command "${command}".\n\n${USAGE}`);
}

function recordCheck<T extends ReturnType<typeof check>>(result: T): T {
  usage?.set({
    "check.problems": result.problems.length,
    "check.warnings": result.warnings.length,
    "check.behavior_changes": result.behavior.length,
  });
  return result;
}

function baseAttrs(): Attrs {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  return {
    "builtwright.version": pkg.version,
    "process.runtime.version": process.version,
    "os.type": process.platform,
    "host.arch": process.arch,
    "host.ci": !!process.env.CI,
    "env.tty": !!process.stdout.isTTY,
    // A best guess at who ran the command, from variables the agents set.
    "env.agent": process.env.CLAUDECODE
      ? "claude-code"
      : process.env.CURSOR_AGENT
        ? "cursor"
        : process.env.CODEX_SANDBOX || process.env.CODEX_HOME
          ? "codex"
          : undefined,
  };
}

/** Appends this command's spans to the local log. Says once, on a terminal, where it is. */
function finishUsage(attrs: Attrs): void {
  if (!usage) return;
  usage.set(attrs);
  const first = writeSpans(usage.spans());
  if (first && process.stderr.isTTY) {
    console.error(
      `\nbuiltwright keeps local usage stats in ${first}. They never leave this machine. \`builtwright stats\` shows them; \`builtwright stats off\` stops it.`,
    );
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
  finishUsage({ "builtwright.exit_code": process.exitCode });
} catch (error) {
  if (
    error instanceof UserError ||
    (error instanceof Error && error.name === "TypeError" && "code" in error)
  ) {
    console.error(error.message);
    process.exitCode = 1;
    finishUsage({
      "builtwright.exit_code": 1,
      "builtwright.error": "user",
      "builtwright.error_message": errorSummary(error.message),
    });
  } else {
    finishUsage({
      "builtwright.exit_code": 1,
      "builtwright.error": "crash",
      "builtwright.error_message": errorSummary(String(error instanceof Error ? error.message : error)),
    });
    throw error;
  }
}
