import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixedPort } from "../../app.js";
import { DEFAULT_EXCLUDE } from "../../config.js";
import { blobId } from "../../coverage.js";
import type { FlowMeta } from "../../meta.js";
import { currentBlobs } from "../affected.js";
import { copies, runCommandFor, scopeOf } from "../check.js";
import { detect } from "../detect.js";
import { git, hashFiles } from "../git.js";
import { globToRegExp, matchesAny } from "../glob.js";
import { entryFor, splitTitle } from "../handoff.js";
import { configuredApp, upsertBlock, withHook } from "../init.js";
import { olderThan } from "../project.js";
import { changedChecks, checksIn } from "../prove.js";

describe("scopeOf", () => {
  const settings = {
    root: "/repo/web",
    flowsDir: "/repo/web/flows",
    product: "/repo/web/PRODUCT.md",
    coverage: { include: ["src/**", "../server/src/**"], exclude: [...DEFAULT_EXCLUDE] },
    baseURL: "http://localhost:3000",
    startsApp: true,
  };

  it("counts app files, and files outside the project only through ../ patterns", () => {
    const files = [
      "src/a.tsx",
      "flows/a.flow.ts",
      "PRODUCT.md",
      "../server/src/b.ts",
      "../docs/c.ts",
      "README.md",
    ];
    const scope = scopeOf(settings, { gitRoot: "/repo", files, messages: "" });
    expect(scope.appFiles).toEqual(["src/a.tsx", "../server/src/b.ts"]);
    expect(scope.flowFiles).toEqual(["flows/a.flow.ts"]);
  });
});

describe("runCommandFor", () => {
  const flows = ["home", "home/count", "home/count/reload", "settings", "settings/profile"].map(
    (id) => ({ id }) as FlowMeta,
  );

  it("names only the subtrees that cover the changed flows", () => {
    expect(runCommandFor(["home/count", "home/count/reload"], flows)).toBe("npx builtwright run home/count");
    expect(runCommandFor(["home/count", "settings/profile"], flows)).toBe(
      "npx builtwright run home/count settings/profile",
    );
  });

  it("runs everything when the change covers every flow or none", () => {
    expect(runCommandFor(["home", "settings", "home/count"], flows)).toBe("npx builtwright run");
    expect(runCommandFor([], flows)).toBe("npx builtwright run");
  });
});

describe("glob", () => {
  it("matches like a gitignore-style glob", () => {
    expect(matchesAny("src/App.tsx", ["src/**"])).toBe(true);
    expect(matchesAny("README.md", ["**/*.md"])).toBe(true);
    expect(matchesAny("docs/a/b.md", ["**/*.md"])).toBe(true);
    expect(matchesAny("src/a.ts", ["*.ts"])).toBe(false);
    expect(matchesAny("index.html", ["index.html"])).toBe(true);
    expect(matchesAny("app/page.tsx", ["{app,src}/**"])).toBe(true);
    expect(globToRegExp("a?c").test("abc")).toBe(true);
  });

  it("excludes docs, tests and tooling by default, but not app code", () => {
    const excluded = (file: string) => matchesAny(file, DEFAULT_EXCLUDE);
    for (const file of [
      "README.md",
      "src/a.test.ts",
      "src/__tests__/x.ts",
      "pnpm-lock.yaml",
      ".github/workflows/ci.yml",
      ".env",
      "builtwright.config.ts",
    ]) {
      expect(excluded(file), file).toBe(true);
    }
    for (const file of ["src/App.tsx", "app/page.tsx", "server/api.ts", "index.html"]) {
      expect(excluded(file), file).toBe(false);
    }
  });
});

describe("upsertBlock", () => {
  const block = "<!-- builtwright:start -->\nnew\n<!-- builtwright:end -->\n";
  it("appends to a file, creates one, and replaces in place", () => {
    expect(upsertBlock("", block)).toBe(block);
    expect(upsertBlock("# Rules\n", block)).toBe(`# Rules\n\n${block}`);
    const old = "# Rules\n\n<!-- builtwright:start -->\nold\n<!-- builtwright:end -->\n\n## More\n";
    expect(upsertBlock(old, block)).toBe(
      "# Rules\n\n<!-- builtwright:start -->\nnew\n<!-- builtwright:end -->\n\n## More\n",
    );
  });
});

describe("withHook", () => {
  it("adds a Cursor stop hook once, keeping other hooks", () => {
    const current = {
      version: 1,
      hooks: { stop: [{ command: "./mine.sh" }], afterFileEdit: [{ command: "fmt" }] },
    };
    const once = withHook(current, "cursor", "npx builtwright check --hook cursor");
    const twice = withHook(once, "cursor", "npx builtwright check --hook cursor");
    expect(twice).toEqual({
      version: 1,
      hooks: {
        stop: [
          { command: "./mine.sh" },
          { command: "npx builtwright check --hook cursor", timeout: 300, loop_limit: 3 },
        ],
        afterFileEdit: [{ command: "fmt" }],
      },
    });
    expect(current.hooks.stop).toHaveLength(1);
  });

  it("adds a Claude Code Stop hook once", () => {
    const once = withHook({ permissions: { allow: [] } }, "claude", "npx builtwright check --hook claude");
    const twice = withHook(once, "claude", "npx builtwright check --hook claude");
    expect(twice).toEqual({
      permissions: { allow: [] },
      hooks: {
        Stop: [
          {
            hooks: [{ type: "command", command: "npx builtwright check --hook claude", timeout: 300 }],
          },
        ],
      },
    });
  });
});

describe("Claude Code's session start", () => {
  it("prints the status once, next to the stop hook", () => {
    const add = (config: unknown) =>
      withHook(config, "claude", "npx builtwright check --hook claude", "npx builtwright status");
    expect(add(add({})).hooks.SessionStart).toEqual([
      { hooks: [{ type: "command", command: "npx builtwright status" }] },
    ]);
  });
});

describe("copies", () => {
  const flow = (id: string, body: string, parent = "home") =>
    ({ id, parent, body, subjects: [], checks: ["a claim"] }) as unknown as FlowMeta;

  it("groups siblings that do the same thing, and leaves other flows alone", () => {
    const flows = [flow("a", "x"), flow("b", "x"), flow("c", "y"), flow("d", "x", "settings")];
    expect(copies(flows).map((group) => group.map((f) => f.id))).toEqual([["a", "b"]]);
  });
});

describe("entryFor", () => {
  const at = "2026-12-10T09:05";

  it("names the file so entries sort by time", () => {
    const entry = entryFor("Add search!", { note: "Done.", branch: "search", at });
    expect(entry.file).toBe("2026-12-10-0905-add-search.md");
    expect(entry.content).toBe("# Add search!\n\n_2026-12-10 09:05 UTC on `search`_\n\nDone.\n");
  });

  it("leaves a TODO when there's no note", () => {
    expect(entryFor("Add search", { at }).content).toContain("<!-- TODO");
  });
});

describe("splitTitle", () => {
  it("takes the first sentence as the title and the rest as the note", () => {
    expect(splitTitle("Add search. It finds notes by title! Tags are left.")).toEqual({
      title: "Add search",
      note: "It finds notes by title! Tags are left.",
    });
    expect(splitTitle("Fix the v1.2 import, e.g. from Notion")).toEqual({
      title: "Fix the v1.2 import, e.g. from Notion",
    });
  });
});

describe("detect", () => {
  const app = (pkg: object, files: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), "builtwright-detect-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    for (const file of files) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), "");
    }
    return dir;
  };

  it("finds the framework, package manager, command, port and source folders", () => {
    const next = detect(
      app({ name: "shop", dependencies: { next: "15" }, scripts: { dev: "next dev" } }, [
        "app/page.tsx",
        "pnpm-lock.yaml",
      ]),
    );
    expect(next).toMatchObject({
      name: "shop",
      framework: "Next.js",
      packageManager: "pnpm",
      command: "pnpm dev",
      url: "http://localhost:3000",
      include: ["app/**"],
    });
    const vite = detect(
      app({ devDependencies: { vite: "7" }, scripts: { dev: "vite --port 4000" } }, [
        "src/main.ts",
        "index.html",
      ]),
    );
    expect(vite).toMatchObject({
      framework: "Vite",
      command: "npm run dev",
      url: "http://localhost:4000",
      include: ["src/**", "index.html"],
    });
    expect(detect(app({ scripts: { start: "node server.js" } })).include).toEqual(["**"]);
  });

  it("moves the app to another port, unless its script sets the port", () => {
    const astro = detect(app({ dependencies: { astro: "5" }, scripts: { dev: "astro dev" } }));
    expect(astro.onPort?.(4322)).toEqual({
      command: "npm run dev -- --port 4322",
      url: "http://localhost:4322",
    });
    const yarn = detect(app({ devDependencies: { vite: "7" }, scripts: { dev: "vite" } }, ["yarn.lock"]));
    expect(yarn.onPort?.(5174)?.command).toBe("yarn dev --port 5174");
    // Plain Node and Create React App read PORT, which the config sets.
    const node = detect(app({ scripts: { start: "node server.js" } }));
    expect(node.onPort?.(3001)).toEqual({ command: "npm run start", url: "http://localhost:3001" });
    const fixed = detect(app({ devDependencies: { vite: "7" }, scripts: { dev: "vite --port 4000" } }));
    expect(fixed.onPort).toBeUndefined();
  });

  it("finds a production server where it listens, not on the dev server's port", () => {
    const kit = detect(app({ devDependencies: { "@sveltejs/kit": "2" }, scripts: { start: "node build" } }));
    expect(kit).toMatchObject({
      framework: "SvelteKit",
      command: "npm run start",
      url: "http://localhost:3000",
    });
    // It reads PORT, and `node build` takes no --port.
    expect(kit.onPort?.(3001)).toEqual({ command: "npm run start", url: "http://localhost:3001" });
    const rr = detect(
      app({
        dependencies: { "@react-router/serve": "7" },
        devDependencies: { "@react-router/dev": "7" },
        scripts: { start: "react-router-serve ./build/server/index.js" },
      }),
    );
    expect(rr).toMatchObject({ framework: "React Router", url: "http://localhost:3000" });
    expect(rr.onPort?.(3001)?.command).toBe("npm run start");
    const preview = detect(app({ devDependencies: { vite: "7" }, scripts: { serve: "vite preview" } }));
    expect(preview.url).toBe("http://localhost:4173");
    expect(preview.onPort?.(4174)?.command).toBe("npm run serve -- --port 4174");
    // A dev script still wins over start.
    const dev = detect(
      app({ devDependencies: { "@sveltejs/kit": "2" }, scripts: { dev: "vite dev", start: "node build" } }),
    );
    expect(dev).toMatchObject({ command: "npm run dev", url: "http://localhost:5173" });
  });

  const appWith = (pkg: object, contents: Record<string, string>) => {
    const dir = app(pkg, Object.keys(contents));
    for (const [file, content] of Object.entries(contents)) writeFileSync(join(dir, file), content);
    return dir;
  };

  it("reads the port the framework's config sets, not one in a block inside it", () => {
    const vite = { devDependencies: { vite: "7" }, scripts: { dev: "vite" } };
    const config = `export default defineConfig({
  // server: { port: 1111 },
  server: { hmr: { port: 24678 }, proxy: { "/api": "http://localhost:8080" }, port: Number(process.env.PORT) || 5180, open: true },
  preview: { port: 4999 },
});`;
    const set = detect(appWith(vite, { "vite.config.ts": config }));
    expect(set.url).toBe("http://localhost:5180");
    expect(set.onPort?.(5181)?.command).toBe("npm run dev -- --port 5181");
    const hmr = detect(
      appWith(vite, { "vite.config.ts": "export default { server: { hmr: { port: 24678 } } };" }),
    );
    expect(hmr.url).toBe("http://localhost:5173");
    const preview = { ...vite, scripts: { start: "vite preview" } };
    expect(detect(appWith(preview, { "vite.config.ts": config })).url).toBe("http://localhost:4999");
    const nuxt = { dependencies: { nuxt: "4" }, scripts: { dev: "nuxt dev" } };
    const nuxtConfig = "export default defineNuxtConfig({ devServer: { port: 3300 } });";
    expect(detect(appWith(nuxt, { "nuxt.config.ts": nuxtConfig })).url).toBe("http://localhost:3300");
    const flag = { ...vite, scripts: { dev: "vite --port 4000" } };
    expect(detect(appWith(flag, { "vite.config.ts": config })).url).toBe("http://localhost:4000");
  });

  it("reads the port a Node server listens on from its file", () => {
    const node = (dev: string, source: string, extra: object = {}) =>
      detect(appWith({ ...extra, scripts: { dev } }, { "server.js": source }));
    const fallback = node("node --watch server.js", "const port = Number(process.env.PORT) || 4100;");
    expect(fallback.url).toBe("http://localhost:4100");
    expect(fallback.onPort?.(4101)).toEqual({ command: "npm run dev", url: "http://localhost:4101" });
    // A number passed to listen ignores PORT, so the app can't be moved.
    const fixed = node("nodemon server.js", "app.listen(4200, () => {});");
    expect(fixed.url).toBe("http://localhost:4200");
    expect(fixed.onPort).toBeUndefined();
    // The page comes from Vite here, not from the API beside it.
    const both = node('concurrently "vite" "node server.js"', "app.listen(4200);", {
      devDependencies: { vite: "7" },
    });
    expect(both.url).toBe("http://localhost:5173");
  });

  it("serves plain HTML that has no script to start it, and says when nothing can start the app", () => {
    const page = detect(appWith({}, { "index.html": "", "js/app.js": "" }));
    expect(page.command).toMatch(/^python3? -m http\.server 3000 --bind 127\.0\.0\.1 2>\/dev\/null$/);
    expect(page).toMatchObject({ url: "http://127.0.0.1:3000", missingScript: false });
    expect(page.include).toEqual(["js/**", "index.html"]);
    expect(page.onPort?.(3001)?.command).toContain("http.server 3001");
    expect(detect(app({ devDependencies: { vite: "7" } }, ["index.html"])).missingScript).toBe(true);
  });
});

describe("hashFiles", () => {
  it("hashes files of an app in a subfolder, past links to folders, whatever their names", () => {
    const repo = mkdtempSync(join(tmpdir(), "builtwright-hash-"));
    const root = join(repo, "apps/web");
    mkdirSync(join(root, "shared"), { recursive: true });
    git(repo, ["init", "-q"]);
    writeFileSync(join(root, "café.ts"), "1\n");
    writeFileSync(join(root, "main.ts"), "2\n");
    symlinkSync(join(root, "shared"), join(root, "a-link"));
    const files = { "café.ts": blobId("1\n"), "main.ts": blobId("2\n") };
    expect(hashFiles(root, ["a-link", "café.ts", "gone.ts", "main.ts"])).toEqual(files);
    expect(currentBlobs(root)).toEqual(files);
  });
});

describe("olderThan", () => {
  it("compares versions by number, prereleases included", () => {
    for (const version of ["1.45.0", "1.51.1", "0.99.0"]) expect(olderThan(version, "1.52")).toBe(true);
    for (const version of ["1.52.0", "1.66.1", "1.100.0", "2.0.0", "1.52.0-alpha-1"])
      expect(olderThan(version, "1.52")).toBe(false);
  });
});

describe("fixedPort", () => {
  it("finds a port set in the command or in PORT, but not {port}", () => {
    expect(fixedPort({ command: "npm run dev -- --port 5174", env: { PORT: "5174" } })).toBe("--port 5174");
    expect(fixedPort({ command: "node server.js", env: { PORT: "3001" } })).toBe("PORT: 3001");
    expect(fixedPort({ command: "vite --port {port}", env: {} })).toBeUndefined();
    expect(fixedPort({ command: "npm run dev", env: { PORT: "{port}" } })).toBeUndefined();
  });
});

describe("changedChecks", () => {
  const flow = (...checks: string[]) =>
    `export default defineFlow({\n  run: async ({ page, check }) => {\n${checks.join("\n")}\n  },\n});\n`;
  const a = `    await check("the list shows", async () => {\n      await expect(list).toHaveText("a (b)");\n    });`;
  const b = `    await check('the counter "counts"', async () => expect(count).toHaveText("1"), { shot: false });`;

  it("finds checks that are new or read differently, ignoring layout", () => {
    expect(changedChecks(undefined, flow(a, b))).toEqual(["the list shows", 'the counter "counts"']);
    expect(changedChecks(flow(a, b), flow(a.replace(/\n\s*/g, " "), b))).toEqual([]);
    expect(changedChecks(flow(a, b), flow(a, b.replace('"1"', '"2"')))).toEqual(['the counter "counts"']);
    expect(changedChecks(flow(a), `// About it\n${flow(a)}`)).toEqual([]);
  });

  it("reads each check up to its own closing bracket", () => {
    const checks = checksIn(flow(a, b, "    return { done: true };"));
    expect([...checks.keys()]).toEqual(["the list shows", 'the counter "counts"']);
    expect(checks.get('the counter "counts"')).toMatch(/\{ shot: false \}\)$/);
  });
});

describe("configuredApp", () => {
  it("reads the command and URL an existing config starts the app with", () => {
    const config = `export default defineConfig({
  // How agents and CI start the app. A server already running at \`url\` is reused.
  app: { command: "npm run dev", url: "http://localhost:3001", env: { PORT: "3001" } },
});`;
    expect(configuredApp(config)).toEqual({ command: "npm run dev", url: "http://localhost:3001" });
  });
  it("leaves a per-worker {port} URL alone", () => {
    expect(configuredApp(`app: { command: "node app.mjs", url: "http://localhost:{port}" }`)).toBeUndefined();
  });
});
