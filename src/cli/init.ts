import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { WORK_DIR } from "../config.js";
import { toPosix } from "../discover.js";
import { renderSpec, upsertSpec } from "../spec.js";
import { detect, installCommand } from "./detect.js";
import { git } from "./git.js";
import { CONFIG_NAMES, UserError } from "./project.js";

const TEMPLATES = fileURLToPath(new URL("../../templates/", import.meta.url));
const BLOCK_START = "<!-- proofwright:start -->";
const BLOCK_END = "<!-- proofwright:end -->";
const FLOWS_DIR = "flows";

export type Hook = "cursor" | "claude";

function template(name: string, vars: Record<string, string>): string {
  return readFileSync(join(TEMPLATES, name), "utf8").replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in vars)) throw new Error(`Template ${name} uses {{${key}}}, which has no value`);
    return vars[key]!;
  });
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

/** Adds a hook command to a hooks JSON object without touching the others. */
export function withHook(config: any, hook: Hook, command: string): any {
  const next = structuredClone(config ?? {});
  if (hook === "cursor") {
    next.version ??= 1;
    next.hooks ??= {};
    const stop = (next.hooks.stop ?? []).filter(
      (entry: any) => !String(entry.command).includes("proofwright"),
    );
    next.hooks.stop = [...stop, { command, timeout: 300, loop_limit: 3 }];
  } else {
    next.hooks ??= {};
    const stop = (next.hooks.Stop ?? []).filter(
      (group: any) => !group.hooks?.some((entry: any) => String(entry.command).includes("proofwright")),
    );
    next.hooks.Stop = [...stop, { hooks: [{ type: "command", command, timeout: 300 }] }];
  }
  return next;
}

export type InitOptions = {
  install: boolean;
  ci: boolean;
  hooks: Hook[] | undefined;
  force: boolean;
};

/** Whether anything answers at `url`. */
const isIgnored = (gitRoot: string, path: string) => git(gitRoot, ["check-ignore", "-q", path]) !== undefined;

export async function isUp(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

export async function init(root: string, options: InitOptions): Promise<void> {
  if (!existsSync(join(root, "package.json"))) {
    throw new UserError("No package.json here. Run `npx proofwright init` in your web app's folder.");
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

  console.log(
    `Setting up proofwright for ${found.framework ?? "your app"} (${found.packageManager}, ${found.command} at ${found.url})\n`,
  );

  if (!CONFIG_NAMES.some((name) => existsSync(join(root, name)))) {
    write(
      join(root, "proofwright.config.ts"),
      template("proofwright.config.ts", {
        command: found.command,
        url: found.url,
        include: JSON.stringify(found.include).replace(/","/g, '", "'),
      }),
    );
  }
  const flowsDir = join(root, FLOWS_DIR);
  const fresh = !existsSync(flowsDir);
  if (fresh) write(join(flowsDir, "home.flow.ts"), template("home.flow.ts", {}));
  write(join(flowsDir, "AGENTS.md"), template("flows-AGENTS.md", { flowsDir: FLOWS_DIR }));

  const productPath = join(root, "PRODUCT.md");
  const product = existsSync(productPath)
    ? readFileSync(productPath, "utf8")
    : template("PRODUCT.md", {
        name: found.name,
        flowsDir: FLOWS_DIR,
        command: found.command,
        url: found.url,
      });
  const withSpec = upsertSpec(product, renderSpec([]));
  if (!existsSync(productPath) || !product.includes("proofwright:behavior")) {
    write(productPath, withSpec, { overwrite: true });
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
    const command = `${cd}npx --no-install proofwright check --hook ${hook}`;
    write(path, `${JSON.stringify(withHook(current, hook, command), null, 2)}\n`, {
      overwrite: true,
    });
  }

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
    write(
      join(gitRoot, ".github", "workflows", "proofwright.yml"),
      template("workflow.yml", { branch, dir, setupSteps, install }),
    );
  }

  const ignorePath = join(root, ".gitignore");
  const ignore = existsSync(ignorePath) ? readFileSync(ignorePath, "utf8") : "";
  if (!ignore.split("\n").some((line) => line.trim().replace(/\/$/, "") === WORK_DIR)) {
    write(ignorePath, `${ignore.trimEnd()}${ignore.trim() ? "\n\n" : ""}# proofwright runs\n${WORK_DIR}/\n`, {
      overwrite: true,
    });
  }

  for (const file of written) console.log(`  wrote ${file}`);
  const shared = [
    agentsPath,
    claudePath,
    ...hooks.map(hookPath),
    join(gitRoot, ".github", "workflows", "proofwright.yml"),
  ];
  for (const path of shared.filter((path) => existsSync(path) && isIgnored(gitRoot, path))) {
    const file = toPosix(relative(root, path));
    console.log(
      `\n! ${file} is gitignored, so it only works on this machine. To share it with your team: git add -f ${file}`,
    );
  }
  if (await isUp(found.url)) {
    console.log(
      `\n! Something is already running at ${found.url}. If it isn't this app, give the app its own port in proofwright.config.ts, or the flows will test the wrong app.`,
    );
  }

  const missing = [
    ...(found.hasProofwright ? [] : ["proofwright"]),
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

  if (!fresh) {
    console.log(
      `\n${written.length ? "Updated" : "Already up to date"}. Your flows and what you wrote in PRODUCT.md are untouched.`,
    );
    return;
  }
  console.log(`
Done. Next:
  1. Ask your coding agent: "Set up proofwright: fill in PRODUCT.md and write flows for this app's main journeys."
  2. npx proofwright run      run every flow (starts the app if needed)
  3. npx proofwright check    what CI and the agent hooks run: spec, coverage, flows load
`);
}
