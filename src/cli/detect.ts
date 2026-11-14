import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

const FRAMEWORKS: { dep: string; name: string; port: number }[] = [
  { dep: "next", name: "Next.js", port: 3000 },
  { dep: "nuxt", name: "Nuxt", port: 3000 },
  { dep: "@remix-run/dev", name: "Remix", port: 5173 },
  { dep: "@react-router/dev", name: "React Router", port: 5173 },
  { dep: "@sveltejs/kit", name: "SvelteKit", port: 5173 },
  { dep: "astro", name: "Astro", port: 4321 },
  { dep: "@angular/core", name: "Angular", port: 4200 },
  { dep: "react-scripts", name: "Create React App", port: 3000 },
  { dep: "gatsby", name: "Gatsby", port: 8000 },
  { dep: "@vue/cli-service", name: "Vue CLI", port: 8080 },
  { dep: "vite", name: "Vite", port: 5173 },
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
const SOURCE_FILES = ["index.html", "middleware.ts", "middleware.js"];

export type Detected = {
  name: string;
  packageManager: PackageManager;
  framework?: string;
  /** The dev command, e.g. `npm run dev`. */
  command: string;
  url: string;
  include: string[];
  hasPlaywright: boolean;
  hasProofwright: boolean;
};

export function detectPackageManager(dir: string): PackageManager {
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
  const port = (script && portIn(scripts[script]!)) || framework?.port || 3000;
  const run = packageManager === "npm" ? "npm run" : packageManager;
  const include = [
    ...SOURCE_DIRS.filter((dir) => existsSync(join(root, dir))).map((dir) => `${dir}/**`),
    ...SOURCE_FILES.filter((file) => existsSync(join(root, file))),
  ];
  return {
    name: typeof pkg.name === "string" && pkg.name ? pkg.name : "Product",
    packageManager,
    framework: framework?.name,
    command: script ? `${run} ${script}` : `${run} dev`,
    url: `http://localhost:${port}`,
    include: include.length ? include : ["**"],
    hasPlaywright: !!deps["@playwright/test"],
    hasProofwright: !!deps.proofwright,
  };
}

export const installCommand = (pm: PackageManager, packages: string[]) =>
  ({
    npm: `npm install -D ${packages.join(" ")}`,
    pnpm: `pnpm add -D ${packages.join(" ")}`,
    yarn: `yarn add -D ${packages.join(" ")}`,
    bun: `bun add -d ${packages.join(" ")}`,
  })[pm];
