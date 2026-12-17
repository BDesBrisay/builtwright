import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { changedLines, isNewFunction } from "../cli/affected.js";
import { titlesGrep } from "../cli/run.js";
import {
  blobId,
  decodeMappings,
  executedLines,
  filesFor,
  mappedLines,
  readMap,
  sourceFiles,
  sourceMapOf,
  unionLines,
} from "../coverage.js";

describe("executedLines", () => {
  const source = "function a() {\n  return 1;\n}\nfunction b() {\n  return 2;\n}\na();\n";
  const fn = (start: number, end: number, count: number) => ({
    ranges: [{ startOffset: start, endOffset: end, count }],
  });

  it("marks the lines of blocks that ran, and not the functions that didn't", () => {
    const script = { ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }] };
    const a = source.indexOf("function a");
    const b = source.indexOf("function b");
    const functions = [
      script,
      fn(a, source.indexOf("function b") - 1, 1),
      fn(b, source.indexOf("a();") - 1, 0),
    ];
    expect(executedLines(source, functions)).toEqual([
      [1, 3],
      [7, 7],
    ]);
  });
});

describe("changedLines", () => {
  it("reads the old side of each hunk, and the lines around an insertion", () => {
    const diff = "@@ -3,2 +3,2 @@\n-a\n+b\n@@ -10 +10,0 @@\n-c\n@@ -20,0 +21,4 @@\n+d\n";
    expect(changedLines(diff)).toEqual([
      [3, 4],
      [10, 10],
      [20, 21],
    ]);
  });

  it("doesn't count an added function as touching the lines around it", () => {
    const method = "@@ -12,0 +13,5 @@\n+\n+  brake(force) {\n+    this.speed -= force;\n+  }\n+\n";
    const fn = "@@ -30,0 +31,3 @@\n+export function terrain(x) {\n+  return Math.sin(x);\n+}\n";
    const arrow = "@@ -40,0 +41,1 @@\n+const half = (n) => { return n / 2; };\n";
    expect(changedLines(method + fn + arrow)).toEqual([]);
  });

  it("counts an inserted statement or a call as touching the lines around it", () => {
    expect(changedLines("@@ -12,0 +13,1 @@\n+    this.brake(2);\n")).toEqual([[12, 13]]);
    expect(changedLines("@@ -12,0 +13,3 @@\n+    if (fast) {\n+      slow();\n+    }\n")).toEqual([[12, 13]]);
    expect(changedLines("@@ -12,0 +13,2 @@\n+  }\n+  brake(force) {\n")).toEqual([[12, 13]]);
  });
});

describe("isNewFunction", () => {
  it("needs a declaration whose braces close", () => {
    expect(isNewFunction(["async load() {", "  await x;", "}"])).toBe(true);
    expect(isNewFunction(["function f() {", "  return '}';", "}"])).toBe(true);
    expect(isNewFunction(["function f() {", "  return 1;"])).toBe(false);
    expect(isNewFunction(["while (x) {", "}"])).toBe(false);
    expect(isNewFunction(["const n = 5;"])).toBe(false);
  });
});

describe("unionLines", () => {
  it("joins the lines from each time a script loaded", () => {
    expect(
      unionLines(
        [
          [1, 3],
          [10, 12],
        ],
        [
          [4, 5],
          [11, 20],
        ],
      ),
    ).toEqual([
      [1, 5],
      [10, 20],
    ]);
  });
});

describe("filesFor", () => {
  const files = ["src/main.tsx", "public/app.css", "docs/index.html", "a/index.js", "b/index.js"];
  it("maps a URL to the file it serves", () => {
    expect(filesFor("http://localhost:5173/src/main.tsx?t=1", "/repo", files)).toEqual(["src/main.tsx"]);
    expect(filesFor("http://localhost:5173/app.css", "/repo", files)).toEqual(["public/app.css"]);
    expect(filesFor("http://127.0.0.1:8000/", "/repo", files)).toEqual(["docs/index.html"]);
    expect(filesFor("http://localhost/@fs/repo/src/main.tsx", "/repo", files)).toEqual(["src/main.tsx"]);
    expect(filesFor("data:text/javascript,1", "/repo", files)).toEqual([]);
    expect(filesFor("http://localhost/nope.js", "/repo", files)).toEqual([]);
  });
});

describe("titlesGrep", () => {
  it("matches exactly the given test titles", () => {
    const grep = new RegExp(titlesGrep(["todos", "todos/add [work]"]));
    expect(grep.test("flows.spec.ts todos @flow:todos")).toBe(true);
    expect(grep.test("flows.spec.ts todos/add [work] @flow:todos")).toBe(true);
    expect(grep.test("flows.spec.ts todos/add [legacy] @flow:todos @flow:todos/add")).toBe(false);
  });
});

describe("blobId", () => {
  it("is git's id for the content", () => {
    expect(blobId("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("source maps", () => {
  it("decodes segments with their source and line", () => {
    expect(decodeMappings("AAAA,IAAI;AACA;;K")).toEqual([
      [
        [0, 0, 0],
        [4, 0, 0],
      ],
      [[0, 0, 1]],
      [],
      [[5]],
    ]);
  });

  it("maps the code that ran in a built script back to its source lines", () => {
    // One built line, "A;B;C", from three source lines; "B;" is a block that didn't run.
    const functions = [
      { ranges: [{ startOffset: 0, endOffset: 5, count: 1 }] },
      { ranges: [{ startOffset: 2, endOffset: 4, count: 0 }] },
    ];
    expect(mappedLines("A;B;C", functions, "AAAA,EACA,EACA")).toEqual(
      new Map([
        [
          0,
          [
            [1, 1],
            [3, 3],
          ],
        ],
      ]),
    );
  });

  it("finds the project file each source is", () => {
    const map = {
      sources: [
        "../../src/App.tsx",
        "webpack:///./src/util.ts",
        "/repo/src/main.ts",
        "../../node_modules/x/x.js",
      ],
      mappings: "",
    };
    const files = ["src/App.tsx", "src/util.ts", "src/main.ts"];
    expect(sourceFiles(map, "http://localhost:4173/assets/index-a1b2.js.map", "/repo", files)).toEqual(
      new Map([
        [0, "src/App.tsx"],
        [1, "src/util.ts"],
        [2, "src/main.ts"],
      ]),
    );
  });

  it("reads an inline source map", async () => {
    const map = { version: 3, sources: ["a.js"], mappings: "AAAA" };
    const source = `a();\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}\n`;
    expect((await sourceMapOf("http://localhost/a.js", source))?.map.sources).toEqual(["a.js"]);
  });

  it("looks for a map beside a script, but not beside a page's inline script", async () => {
    const asked: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL) => {
      asked.push(String(input));
      return new Response("", { status: 404 });
    }) as typeof fetch;
    try {
      await sourceMapOf("http://localhost:4100/notes", "go();");
      await sourceMapOf("http://localhost:4100/", "go();");
      await sourceMapOf("http://localhost:4100/assets/app-1a2b.js", "go();");
    } finally {
      globalThis.fetch = real;
    }
    expect(asked).toEqual(["http://localhost:4100/assets/app-1a2b.js.map"]);
  });

  it("joins an index map, as Turbopack writes one per chunk, into one", () => {
    const map = readMap({
      version: 3,
      sections: [
        {
          offset: { line: 0, column: 0 },
          map: { sources: ["a.ts"], sourcesContent: ["a"], mappings: "AAAA" },
        },
        // The second module starts 2 lines down, 3 columns in.
        { offset: { line: 2, column: 3 }, map: { sources: ["b.ts"], mappings: "AACA,EAAC;AACA" } },
      ],
    });
    expect(map?.sources).toEqual(["a.ts", "b.ts"]);
    expect(map?.sourcesContent).toEqual(["a", null]);
    expect(decodeMappings(map!.mappings)).toEqual([
      [[0, 0, 0]],
      [],
      [
        [3, 1, 1],
        [5, 1, 1],
      ],
      [[0, 1, 2]],
    ]);
  });

  it("reads the map beside built server code from disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bw-map-"));
    try {
      writeFileSync(
        join(dir, "chunk.js.map"),
        JSON.stringify({
          version: 3,
          sections: [{ offset: { line: 0, column: 0 }, map: { sources: ["a.ts"], mappings: "AAAA" } }],
        }),
      );
      const url = pathToFileURL(join(dir, "chunk.js")).href;
      const found = await sourceMapOf(url, "a();\n//# sourceMappingURL=chunk.js.map\n");
      expect(found?.map.sources).toEqual(["a.ts"]);
      expect(found?.url).toBe(`${url}.map`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
