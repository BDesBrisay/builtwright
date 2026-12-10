import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_EXCLUDE } from "../../config.js";
import type { FlowMeta } from "../../meta.js";
import { copies, runCommandFor, scopeOf } from "../check.js";
import { detect } from "../detect.js";
import { globToRegExp, matchesAny } from "../glob.js";
import { entryFor } from "../handoff.js";
import { upsertBlock, withHook } from "../init.js";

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
    expect(runCommandFor(["home/count", "home/count/reload"], flows)).toBe("npx proofwright run home/count");
    expect(runCommandFor(["home/count", "settings/profile"], flows)).toBe(
      "npx proofwright run home/count settings/profile",
    );
  });

  it("runs everything when the change covers every flow or none", () => {
    expect(runCommandFor(["home", "settings", "home/count"], flows)).toBe("npx proofwright run");
    expect(runCommandFor([], flows)).toBe("npx proofwright run");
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
      "proofwright.config.ts",
    ]) {
      expect(excluded(file), file).toBe(true);
    }
    for (const file of ["src/App.tsx", "app/page.tsx", "server/api.ts", "index.html"]) {
      expect(excluded(file), file).toBe(false);
    }
  });
});

describe("upsertBlock", () => {
  const block = "<!-- proofwright:start -->\nnew\n<!-- proofwright:end -->\n";
  it("appends to a file, creates one, and replaces in place", () => {
    expect(upsertBlock("", block)).toBe(block);
    expect(upsertBlock("# Rules\n", block)).toBe(`# Rules\n\n${block}`);
    const old = "# Rules\n\n<!-- proofwright:start -->\nold\n<!-- proofwright:end -->\n\n## More\n";
    expect(upsertBlock(old, block)).toBe(
      "# Rules\n\n<!-- proofwright:start -->\nnew\n<!-- proofwright:end -->\n\n## More\n",
    );
  });
});

describe("withHook", () => {
  it("adds a Cursor stop hook once, keeping other hooks", () => {
    const current = {
      version: 1,
      hooks: { stop: [{ command: "./mine.sh" }], afterFileEdit: [{ command: "fmt" }] },
    };
    const once = withHook(current, "cursor", "npx proofwright check --hook cursor");
    const twice = withHook(once, "cursor", "npx proofwright check --hook cursor");
    expect(twice).toEqual({
      version: 1,
      hooks: {
        stop: [
          { command: "./mine.sh" },
          { command: "npx proofwright check --hook cursor", timeout: 300, loop_limit: 3 },
        ],
        afterFileEdit: [{ command: "fmt" }],
      },
    });
    expect(current.hooks.stop).toHaveLength(1);
  });

  it("adds a Claude Code Stop hook once", () => {
    const once = withHook({ permissions: { allow: [] } }, "claude", "npx proofwright check --hook claude");
    const twice = withHook(once, "claude", "npx proofwright check --hook claude");
    expect(twice).toEqual({
      permissions: { allow: [] },
      hooks: {
        Stop: [
          {
            hooks: [{ type: "command", command: "npx proofwright check --hook claude", timeout: 300 }],
          },
        ],
      },
    });
  });
});

describe("Claude Code's session start", () => {
  it("prints the status once, next to the stop hook", () => {
    const add = (config: unknown) =>
      withHook(config, "claude", "npx proofwright check --hook claude", "npx proofwright status");
    expect(add(add({})).hooks.SessionStart).toEqual([
      { hooks: [{ type: "command", command: "npx proofwright status" }] },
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

describe("detect", () => {
  const app = (pkg: object, files: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), "proofwright-detect-"));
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
});
