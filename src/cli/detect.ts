import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** `portFlag`: its dev server takes `--port`. Every app started by `init`'s config also gets `PORT`. */
const FRAMEWORKS: { dep: string; name: string; port: number; portFlag: boolean }[] = [
  { dep: "next", name: "Next.js", port: 3000, portFlag: true },
  { dep: "nuxt", name: "Nuxt", port: 3000, portFlag: true },
  { dep: "@remix-run/dev", name: "Remix", port: 5173, portFlag: true },
  { dep: "@react-router/dev", name: "React Router", port: 5173, portFlag: true },
  { dep: "@sveltejs/kit", name: "SvelteKit", port: 5173, portFlag: true },
  { dep: "astro", name: "Astro", port: 4321, portFlag: true },
  { dep: "@angular/core", name: "Angular", port: 4200, portFlag: true },
  { dep: "react-scripts", name: "Create React App", port: 3000, portFlag: false },
  { dep: "gatsby", name: "Gatsby", port: 8000, portFlag: true },
  { dep: "@vue/cli-service", name: "Vue CLI", port: 8080, portFlag: true },
  { dep: "vite", name: "Vite", port: 5173, portFlag: true },
];

const SOURCE_DIRS = [
  "src",
  "app",
  "pages",
  "components",
  "lib",
  "server",
  "api",
  "routes",
  "public",
  "styles",
  "hooks",
  "store",
  "layouts",
  "plugins",
  "middleware",
  "js",
  "css",
  "assets",
];
/** Code at the top of the folder: `index.html`, `middleware.ts`, or a small app's `server.js` and `app.js`. */
const ROOT_SOURCE = /^[^.].*\.(?:[cm]?[jt]sx?|vue|svelte|css|html)$/;
/** Tooling, not app code: `vite.config.ts`, `eslint.config.js`, `.prettierrc.cjs`, type declarations. */
const ROOT_TOOLING = /(?:^|[.-])config\.|rc\.[cm]?[jt]s$|\.d\.[cm]?ts$|\.(?:test|spec)\./;

export type Detected = {
  name: string;
  packageManager: PackageManager;
  framework?: string;
  /** The dev command, e.g. `npm run dev`. */
  command: string;
  /** package.json has no dev, start or serve script, and there's no page to serve: `command` won't run. */
  missingScript: boolean;
  /** The app is plain HTML, and `command` a file server for it. */
  servesFiles: boolean;
  url: string;
  /**
   * The same command and URL on another port, or nothing when the dev script sets its own port.
   * The app gets `PORT` from the config, and `--port` when its framework takes one.
   */
  onPort?: (port: number) => { command: string; url: string };
  include: string[];
  hasPlaywright: boolean;
  hasBuiltWright: boolean;
};

function detectPackageManager(dir: string): PackageManager {
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))) return "bun";
  return "npm";
}

/** A port set in the script itself: `--port 4000`, `-p 4000` or `PORT=4000`. */
const portIn = (script: string) =>
  Number(script.match(/(?:--port[ =]|-p\s+|PORT=)(\d{2,5})/)?.[1]) || undefined;

/** Where each framework's config sets its dev server's port: the file, and the section it's in. */
const PORT_CONFIGS: Record<string, { file: string; section: string }> = {
  Nuxt: { file: "nuxt.config", section: "devServer" },
  Astro: { file: "astro.config", section: "server" },
  "Vue CLI": { file: "vue.config", section: "devServer" },
  Vite: { file: "vite.config", section: "server" },
  SvelteKit: { file: "vite.config", section: "server" },
  "React Router": { file: "vite.config", section: "server" },
  Remix: { file: "vite.config", section: "server" },
};

/** The last number in a port's value: `4000`, or the fallback in `Number(process.env.PORT) || 4000`. */
const lastPort = (value: string) => Number(value.match(/\b(\d{2,5})\b[^\d]*$/)?.[1]) || undefined;

/**
 * `port` directly in a config's `section: { ... }`, not in a block inside it, such as Vite's
 * `server.hmr.port`. Read from the source, since the config may need packages to load.
 */
export function portInSection(source: string, section: string): number | undefined {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, "$1");
  const start = new RegExp(String.raw`\b${section}\s*:\s*\{`).exec(code);
  if (!start) return undefined;
  let depth = 1;
  let own = "";
  for (const char of code.slice(start.index + start[0].length)) {
    if (char === "}") depth--;
    if (!depth) break;
    if (depth === 1) own += char;
    if (char === "{") depth++;
  }
  const value = /\bport\s*:\s*([^,\n]+)/.exec(own)?.[1];
  return value ? lastPort(value) : undefined;
}

/** The port a framework's config file gives its dev server, or `vite preview`. */
function portInConfig(root: string, framework: string | undefined, script: string): number | undefined {
  const config = PORT_CONFIGS[framework ?? ""];
  if (!config) return undefined;
  const file = ["ts", "js", "mts", "mjs", "cts", "cjs"]
    .map((extension) => join(root, `${config.file}.${extension}`))
    .find((path) => existsSync(path));
  const section = /\bvite\s+preview\b/.test(script) ? "preview" : config.section;
  return file ? portInSection(readFileSync(file, "utf8"), section) : undefined;
}

/**
 * The port a script's own server file listens on: `PORT`'s fallback (`process.env.PORT || 4000`,
 * which moves with `PORT`), or a number passed to `listen`, which doesn't (`fixed`).
 */
function portInServer(root: string, script: string): { port: number; fixed: boolean } | undefined {
  if (!/\b(?:node|nodemon|tsx|ts-node|bun)\s/.test(script)) return undefined;
  // With a front end started beside it (`concurrently "vite" "node api.js"`), the page is elsewhere.
  if (/\b(?:concurrently|npm-run-all|run-p|vite|next)\b|[^&]&(?!&)/.test(script)) return undefined;
  const file = script.match(
    /(?:^|(?<!--import|--require|--loader|-r)\s)([\w@./-]+\.[cm]?[jt]s)(?=\s|$)/,
  )?.[1];
  if (!file || !existsSync(join(root, file))) return undefined;
  const source = readFileSync(join(root, file), "utf8");
  const fallback = /process\.env\.PORT\)?\s*(?:\|\||\?\?)\s*["'`]?(\d{2,5})\b/.exec(source)?.[1];
  if (fallback) return { port: Number(fallback), fixed: false };
  const listens = /\.listen\(\s*(\d{2,5})\b/.exec(source)?.[1];
  return listens ? { port: Number(listens), fixed: true } : undefined;
}

/**
 * A script that serves a production build listens where that server does, not where the
 * framework's dev server would: `vite preview` on 4173, and Node servers such as SvelteKit's
 * `node build` and `react-router-serve` on `PORT`, else 3000. Those take no `--port`.
 */
function productionServer(script: string, framework: string | undefined) {
  if (/\bvite\s+preview\b/.test(script)) return { port: 4173, portFlag: true };
  if (/\b(?:react-router-serve|remix-serve)\b/.test(script)) return { port: 3000, portFlag: false };
  if (/^\s*node\s/.test(script)) return { port: framework === "Astro" ? 4321 : 3000, portFlag: false };
  return undefined;
}

export function detect(root: string, lockfileDirs: readonly string[] = [root]): Detected {
  const pkgPath = join(root, "package.json");
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, "utf8")) : {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
  const scripts = (pkg.scripts ?? {}) as Record<string, string>;
  const framework = FRAMEWORKS.find((candidate) => deps[candidate.dep]);
  const packageManager = lockfileDirs.map(detectPackageManager).find((pm) => pm !== "npm") ?? "npm";
  const script = ["dev", "start", "serve"].find((name) => scripts[name]);
  const source = script ? scripts[script]! : "";
  const own = portInServer(root, source);
  const fixedPort = portIn(source) ?? (own?.fixed ? own.port : undefined);
  const production = productionServer(source, framework?.name);
  const server = (own && { port: own.port, portFlag: false }) || production || framework;
  // A production Node server doesn't read the dev server's config; `vite preview` does.
  const configured =
    own || (production && !production.portFlag) ? undefined : portInConfig(root, framework?.name, source);
  const port = fixedPort ?? configured ?? server?.port ?? 3000;
  const run = packageManager === "npm" ? "npm run" : packageManager;
  // Plain HTML needs only a file server, and a page's folder often has no scripts at all.
  const pages =
    script || framework
      ? undefined
      : [".", "public"].find((dir) => existsSync(join(root, dir, "index.html")));
  // It logs every request, which would fill the run's output.
  const quiet = process.platform === "win32" ? "2>NUL" : "2>/dev/null";
  const python = process.platform === "win32" ? "python" : "python3";
  const folder = pages === "." ? "" : ` --directory ${pages}`;
  const serve = (on: number) => `${python} -m http.server ${on} --bind 127.0.0.1${folder} ${quiet}`;
  const command = pages ? serve(port) : `${run} ${script ?? "dev"}`;
  const include = [
    ...SOURCE_DIRS.filter((dir) => existsSync(join(root, dir))).map((dir) => `${dir}/**`),
    ...readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && ROOT_SOURCE.test(entry.name) && !ROOT_TOOLING.test(entry.name))
      .map((entry) => entry.name)
      .sort(),
  ];
  return {
    name: typeof pkg.name === "string" && pkg.name ? pkg.name : "Product",
    packageManager,
    framework: framework?.name,
    command,
    missingScript: !script && !pages,
    servesFiles: !!pages,
    url: pages ? `http://127.0.0.1:${port}` : `http://localhost:${port}`,
    ...(fixedPort
      ? {}
      : {
          onPort: (other: number) => ({
            command: pages
              ? serve(other)
              : server?.portFlag
                ? `${command}${packageManager === "npm" ? " --" : ""} --port ${other}`
                : command,
            url: pages ? `http://127.0.0.1:${other}` : `http://localhost:${other}`,
          }),
        }),
    include: include.length ? include : ["**"],
    hasPlaywright: !!deps["@playwright/test"],
    hasBuiltWright: !!deps.builtwright,
  };
}

export const installCommand = (pm: PackageManager, packages: string[]) =>
  ({
    npm: `npm install -D ${packages.join(" ")}`,
    pnpm: `pnpm add -D ${packages.join(" ")}`,
    yarn: `yarn add -D ${packages.join(" ")}`,
    bun: `bun add -d ${packages.join(" ")}`,
  })[pm];
