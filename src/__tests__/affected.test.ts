import { describe, expect, it } from "vitest";
import { changedLines } from "../cli/affected.js";
import { titlesGrep } from "../cli/run.js";
import { blobId, executedLines, filesFor } from "../coverage.js";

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
