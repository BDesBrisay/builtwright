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

export function detect(root: string, lockfileDirs: readonly string[] = [root]): Detected {
  const pkgPath = join(root, "package.json");
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, "utf8")) : {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
  const scripts = (pkg.scripts ?? {}) as Record<string, string>;
  const framework = FRAMEWORKS.find((candidate) => deps[candidate.dep]);
  const packageManager = lockfileDirs.map(detectPackageManager).find((pm) => pm !== "npm") ?? "npm";
  const script = ["dev", "start", "serve"].find((name) => scripts[name]);
  const fixedPort = script ? portIn(scripts[script]!) : undefined;
  const port = fixedPort || framework?.port || 3000;
  const run = packageManager === "npm" ? "npm run" : packageManager;
  const command = script ? `${run} ${script}` : `${run} dev`;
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
    url: `http://localhost:${port}`,
    ...(fixedPort
      ? {}
      : {
          onPort: (other: number) => ({
            command: framework?.portFlag
              ? `${command}${packageManager === "npm" ? " --" : ""} --port ${other}`
              : command,
            url: `http://localhost:${other}`,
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
