import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isUp, nextFreePort, serverAt } from "../app.js";
import { WORK_DIR } from "../config.js";
import { toPosix } from "../discover.js";
import { checksIn, type FlowMeta } from "../meta.js";
import { renderSpec, upsertSpec } from "../spec.js";
import { WORKLOG_DIR } from "./check.js";
import { detect, installCommand } from "./detect.js";
import { git } from "./git.js";
import { entryFor, ROADMAP_FILE } from "./handoff.js";
import { CONFIG_NAMES, findProject, loadFlows, UserError } from "./project.js";

const TEMPLATES = fileURLToPath(new URL("../../templates/", import.meta.url));
const BLOCK_START = "<!-- builtwright:start -->";
const BLOCK_END = "<!-- builtwright:end -->";
const FLOWS_DIR = "flows";

export type Hook = "cursor" | "claude";

function template(name: string, vars: Record<string, string>): string {
  return readFileSync(join(TEMPLATES, name), "utf8").replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in vars)) throw new Error(`Template ${name} uses {{${key}}}, which has no value`);
    return vars[key]!;
  });
}

/**
 * What `check` will say the starter flow proves, read from its source, so PRODUCT.md lists it from
 * the start: `check --ci` passes on a commit made right after `init`, and the first change's
 * behavior diff doesn't list the starter as new.
 */
export function starterMeta(source: string): FlowMeta {
  const field = (name: string) => {
    const literal = new RegExp(String.raw`\b${name}:\s*("(?:[^"\\\n]|\\.)*")`).exec(source)?.[1];
    return literal ? (JSON.parse(literal) as string) : undefined;
  };
  const { names, dynamic } = checksIn(source);
  return {
    id: "home",
    file: `${FLOWS_DIR}/home.flow.ts`,
    title: field("title") ?? "home",
    description: field("description"),
    tags: [],
    writes: false,
    slow: false,
    subjects: [],
    checks: names,
    dynamicChecks: dynamic,
    body: "",
    covers: [],
  };
}

/**
 * The command and URL an existing config starts the app with, so a second `init` describes the app
 * the flows run against, not the one it would pick today (whose port may since have been taken).
 */
export function configuredApp(config: string): { command: string; url: string } | undefined {
  const field = (name: string) =>
    new RegExp(String.raw`\b${name}:\s*["'\x60]([^"'\x60\n]+)["'\x60]`).exec(config)?.[1];
  const command = field("command");
  const url = field("url");
  return command && url && !url.includes("{") ? { command, url } : undefined;
}

/** Replaces the marked block in a file, or appends it. */
export function upsertBlock(content: string, block: string): string {
  const start = content.indexOf(BLOCK_START);
  const end = content.indexOf(BLOCK_END);
  if (start >= 0 && end > start) {
    return content.slice(0, start) + block.trim() + content.slice(end + BLOCK_END.length);
  }
  return content.trim() ? `${content.trimEnd()}\n\n${block.trim()}\n` : `${block.trim()}\n`;
}

/**
 * Adds a stop hook to a hooks JSON object without touching the others. In Claude Code, `onStart`
 * runs when a session starts, and its output is the first thing the agent reads.
 */
export function withHook(config: any, hook: Hook, command: string, onStart?: string): any {
  const next = structuredClone(config ?? {});
  if (hook === "cursor") {
    next.version ??= 1;
    next.hooks ??= {};
    const stop = (next.hooks.stop ?? []).filter(
      (entry: any) => !String(entry.command).includes("builtwright"),
    );
    next.hooks.stop = [...stop, { command, timeout: 300, loop_limit: 3 }];
  } else {
    next.hooks ??= {};
    const stop = (next.hooks.Stop ?? []).filter(
      (group: any) => !group.hooks?.some((entry: any) => String(entry.command).includes("builtwright")),
    );
    next.hooks.Stop = [...stop, { hooks: [{ type: "command", command, timeout: 300 }] }];
    if (onStart) {
      const start = (next.hooks.SessionStart ?? []).filter(
        (group: any) => !group.hooks?.some((entry: any) => String(entry.command).includes("builtwright")),
      );
      next.hooks.SessionStart = [...start, { hooks: [{ type: "command", command: onStart }] }];
    }
  }
  return next;
}

export type InitOptions = {
  install: boolean;
  ci: boolean;
  hooks: Hook[] | undefined;
  force: boolean;
};

const isIgnored = (gitRoot: string, path: string) => git(gitRoot, ["check-ignore", "-q", path]) !== undefined;

/** The server at `url` when it was started outside this folder, so it can't be this app. */
function foreignServer(url: string, root: string) {
  const server = serverAt(url);
  if (!server?.cwd) return undefined;
  const here = realpathSync(root);
  const inside = (folder: string, parent: string) => folder === parent || folder.startsWith(parent + sep);
  return inside(server.cwd, here) || inside(here, server.cwd)
    ? undefined
    : { pid: server.pid, cwd: server.cwd };
}

export async function init(root: string, options: InitOptions): Promise<void> {
  if (!existsSync(join(root, "package.json"))) {
    throw new UserError("No package.json here. Run `npx builtwright init` in your web app's folder.");
  }
  const gitRoot = git(root, ["rev-parse", "--show-toplevel"])?.trim() ?? root;
  const dir = toPosix(relative(gitRoot, root)) || ".";
  const prefix = dir === "." ? "" : `${dir}/`;
  const cd = dir === "." ? "" : `cd ${dir} && `;
  const found = detect(root, dir === "." ? [root] : [root, gitRoot]);
  const written: string[] = [];
  const write = (path: string, content: string, { overwrite = false } = {}) => {
    if (existsSync(path) && ((!overwrite && !options.force) || readFileSync(path, "utf8") === content))
      return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    written.push(toPosix(relative(root, path)) || path);
  };

  const configPath = CONFIG_NAMES.map((name) => join(root, name)).find((path) => existsSync(path));
  const newConfig = !configPath;
  // Another project's app on the usual port would answer for this one, and its flows would pass.
  const taken =
    newConfig && found.onPort && (await isUp(found.url)) ? foreignServer(found.url, root) : undefined;
  const port = taken ? await nextFreePort(Number(new URL(found.url).port) + 1) : undefined;
  const app = taken && port && found.onPort ? found.onPort(port) : undefined;
  const { command, url } =
    app ?? (configPath ? configuredApp(readFileSync(configPath, "utf8")) : undefined) ?? found;

  console.log(
    `Setting up builtwright for ${found.framework ?? "your app"} (${found.packageManager}, ${command} at ${url})\n`,
  );

  if (newConfig) {
    write(
      join(root, "builtwright.config.ts"),
      template("builtwright.config.ts", {
        command,
        url,
        env: app && !found.servesFiles ? `, env: { PORT: "${port}" }` : "",
        include: JSON.stringify(found.include).replace(/","/g, '", "'),
      }),
    );
  }
  const flowsDir = join(root, FLOWS_DIR);
  const fresh = !existsSync(flowsDir);
  const starter = template("home.flow.ts", {});
  if (fresh) write(join(flowsDir, "home.flow.ts"), starter);
  write(join(flowsDir, "AGENTS.md"), template("flows-AGENTS.md", { flowsDir: FLOWS_DIR }));

  const productPath = join(root, "PRODUCT.md");
  const productExisted = existsSync(productPath);
  const product = productExisted
    ? readFileSync(productPath, "utf8")
    : template("PRODUCT.md", {
        name: found.name,
        flowsDir: FLOWS_DIR,
        command,
        url,
      });
  const withSpec = upsertSpec(product, renderSpec(fresh ? [starterMeta(starter)] : []));
  // Flows that are already here are listed once Playwright can load them, after the install below.
  const listFlows = !fresh && (!existsSync(productPath) || !product.includes("builtwright:behavior"));
  if (!existsSync(productPath) || !product.includes("builtwright:behavior")) {
    write(productPath, withSpec, { overwrite: true });
  }

  write(join(root, ROADMAP_FILE), template("ROADMAP.md", {}));
  if (!existsSync(join(root, WORKLOG_DIR))) {
    const entry = entryFor("Set up builtwright", {
      note: "Added the config, a starter flow, the roadmap and this work log.",
    });
    write(join(root, WORKLOG_DIR, entry.file), entry.content);
  }

  const block = template("agents-block.md", {
    where: dir === "." ? "" : ` The app lives in \`${dir}/\`; run the commands below from there.`,
    prefix,
    flowsDir: FLOWS_DIR,
  });
  const agentsPath = join(gitRoot, "AGENTS.md");
  const agents = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : "";
  write(agentsPath, upsertBlock(agents, block), { overwrite: true });
  const claudePath = join(gitRoot, "CLAUDE.md");
  const usesClaude =
    existsSync(claudePath) || existsSync(join(gitRoot, ".claude")) || !!options.hooks?.includes("claude");
  if (existsSync(claudePath)) {
    const claude = readFileSync(claudePath, "utf8");
    if (!claude.includes("@AGENTS.md")) write(claudePath, upsertBlock(claude, block), { overwrite: true });
  } else if (usesClaude) write(claudePath, "@AGENTS.md\n");

  const hooks = options.hooks ?? (usesClaude ? ["cursor", "claude"] : ["cursor"]);
  const hookPath = (hook: Hook) =>
    hook === "cursor" ? join(gitRoot, ".cursor", "hooks.json") : join(gitRoot, ".claude", "settings.json");
  for (const hook of hooks) {
    const path = hookPath(hook);
    const current = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    const cli = `${cd}npx --no-install builtwright`;
    write(
      path,
      `${JSON.stringify(withHook(current, hook, `${cli} check --hook ${hook}`, `${cli} status`), null, 2)}\n`,
      {
        overwrite: true,
      },
    );
  }

  const workflowPath = join(gitRoot, ".github", "workflows", "builtwright.yml");
  if (options.ci) {
    const pm = found.packageManager;
    const branch =
      git(gitRoot, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])
        ?.trim()
        .replace(/^origin\//, "") || "main";
    const lockfile = {
      npm: "package-lock.json",
      pnpm: "pnpm-lock.yaml",
      yarn: "yarn.lock",
      bun: "bun.lock",
    }[pm];
    const ownLockfile = dir !== "." && existsSync(join(root, lockfile));
    const setupSteps = [
      ...(pm === "pnpm" ? ["      - uses: pnpm/action-setup@v4"] : []),
      ...(pm === "bun" ? ["      - uses: oven-sh/setup-bun@v2"] : []),
      "      - uses: actions/setup-node@v4",
      "        with:",
      "          node-version: 22",
      ...(pm === "bun" ? [] : [`          cache: ${pm}`]),
      ...(pm !== "bun" && ownLockfile ? [`          cache-dependency-path: ${dir}/${lockfile}`] : []),
    ].join("\n");
    const install = {
      npm: "npm ci",
      pnpm: "pnpm install --frozen-lockfile",
      yarn: "yarn install --frozen-lockfile",
      bun: "bun install",
    }[pm];
    write(workflowPath, template("workflow.yml", { branch, dir, setupSteps, install }));
  } else if (existsSync(workflowPath)) {
    console.log(
      "Found .github/workflows/builtwright.yml. To run only locally, disable the workflow on GitHub or remove the file from the repository.",
    );
  }

  const ignorePath = join(root, ".gitignore");
  const ignore = existsSync(ignorePath) ? readFileSync(ignorePath, "utf8") : "";
  const listed = (dir: string) => ignore.split("\n").some((line) => line.trim().replace(/\/$/, "") === dir);
  const additions = [
    ...(listed(WORK_DIR) ? [] : [`# builtwright runs\n${WORK_DIR}/`]),
    // A project new to git would otherwise commit its packages with the first `git add -A`.
    ...(existsSync(join(root, "package.json")) && !isIgnored(root, "node_modules")
      ? ["# packages\nnode_modules/"]
      : []),
  ];
  if (additions.length) {
    write(ignorePath, `${ignore.trimEnd()}${ignore.trim() ? "\n\n" : ""}${additions.join("\n\n")}\n`, {
      overwrite: true,
    });
  }

  for (const file of written) console.log(`  wrote ${file}`);
  const shared = [agentsPath, claudePath, ...hooks.map(hookPath), ...(options.ci ? [workflowPath] : [])];
  for (const path of shared.filter((path) => existsSync(path) && isIgnored(gitRoot, path))) {
    const file = toPosix(relative(root, path));
    console.log(
      `\n! ${file} is gitignored, so it only works on this machine. To share it with your team: git add -f ${file}`,
    );
  }
  if (app && taken) {
    console.log(
      `\n${found.url} is taken by an app started in ${taken.cwd} (pid ${taken.pid}), so this app gets ${url}: the config starts it ${found.servesFiles ? "there." : `with PORT=${port}${command === found.command ? "" : " and --port"}. If your app sets its port another way, change it in builtwright.config.ts.`}`,
    );
  } else if (fresh && (await isUp(found.url))) {
    console.log(
      `\n! Something is already running at ${found.url}. If it isn't this app, give the app its own port in builtwright.config.ts, or the flows will test the wrong app.`,
    );
  }

  if (newConfig && found.missingScript) {
    console.log(
      `\n! package.json has no dev, start or serve script, so \`${command}\` won't start the app. Add the script, or set \`app.command\` and \`app.url\` in builtwright.config.ts.`,
    );
  }

  const missing = [
    ...(found.hasBuiltWright ? [] : ["builtwright"]),
    ...(found.hasPlaywright ? [] : ["@playwright/test"]),
  ];
  if (options.install) {
    if (missing.length) {
      const command = installCommand(found.packageManager, missing);
      console.log(`\n$ ${command}`);
      execSync(command, { cwd: root, stdio: "inherit" });
    }
    console.log("\n$ npx playwright install chromium");
    execSync("npx playwright install chromium", { cwd: root, stdio: "inherit" });
  } else if (missing.length) {
    console.log(
      `\nInstall: ${installCommand(found.packageManager, missing)} && npx playwright install chromium`,
    );
  }

  if (listFlows) {
    try {
      const { flows } = loadFlows(findProject(root));
      writeFileSync(productPath, upsertSpec(readFileSync(productPath, "utf8"), renderSpec(flows)));
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      console.log(
        "\n! Couldn't load your flows to list them in PRODUCT.md. Run `npx builtwright check` once they load.",
      );
    }
  }

  if (!fresh) {
    console.log(
      `\n${written.length ? "Updated" : "Already up to date"}. Your flows${productExisted ? " and what you wrote in PRODUCT.md" : ""} are untouched.`,
    );
    return;
  }
  console.log(`
Done. Next:
  1. npx builtwright run    run the starter flow in a real browser
  2. Ask your coding agent: "Set up builtwright: fill in PRODUCT.md and ROADMAP.md, and write flows for this app's main journeys."
  3. Commit. From then on, every change your agents make comes with a passing flow.${
    usesClaude || options.hooks
      ? ""
      : "\n\nUsing Claude Code? `npx builtwright init --hooks cursor,claude` adds its CLAUDE.md and hooks."
  }
`);
}
