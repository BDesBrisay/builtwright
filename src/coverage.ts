import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { Page } from "@playwright/test";

/**
 * What each test runs, recorded while `builtwright run` runs it, so the next run can pick only
 * the tests a change can affect. In Chromium it records which lines of each script ran; for
 * anything else the page loads (other browsers, CSS, HTML, scripts the dev server transforms) it
 * records the whole file.
 */

/** Set by `builtwright run`: the app files to watch for, as a JSON file. Without it, nothing is recorded. */
export const RECORD_ENV = "BUILTWRIGHT_RECORD";
export const PARTS_DIR = "parts";

export type FilesList = { root: string; files: string[]; parts: string };
/** Inclusive, 1-based line ranges. */
export type LineRanges = [number, number][];
/** Per file: the content's git blob id, and the lines that ran, or none for "the whole file". */
export type FileUse = { blob: string; lines?: LineRanges };
export type TestUse = { title: string; files: Record<string, FileUse> };

/** The id git gives this content: `git hash-object`. */
export const blobId = (content: Buffer | string) => {
  const bytes = typeof content === "string" ? Buffer.from(content) : content;
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
};

type V8Function = { ranges: { startOffset: number; endOffset: number; count: number }[] };

/**
 * The lines that ran, from V8's block coverage. Ranges are nested and come outer first, so
 * painting them in order leaves each character marked by its innermost block.
 */
export function executedLines(source: string, functions: readonly V8Function[]): LineRanges {
  const ran = new Uint8Array(source.length);
  for (const fn of functions) {
    for (const range of fn.ranges) ran.fill(range.count > 0 ? 1 : 0, range.startOffset, range.endOffset);
  }
  const ranges: LineRanges = [];
  let line = 1;
  let lineRan = false;
  const close = () => {
    if (!lineRan) return;
    const last = ranges.at(-1);
    if (last && last[1] === line - 1) last[1] = line;
    else ranges.push([line, line]);
  };
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") {
      close();
      line++;
      lineRan = false;
    } else if (ran[i] && !/\s/.test(source[i]!)) lineRan = true;
  }
  close();
  return ranges;
}

/** The project files a URL serves: by path suffix, or Vite's `/@fs/` absolute paths. */
export function filesFor(url: string, root: string, files: readonly string[]): string[] {
  let path: string;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return [];
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return [];
  }
  if (path.startsWith("/@fs/")) {
    const absolute = path.slice("/@fs".length);
    path = isAbsolute(absolute) ? relative(root, absolute) : absolute;
  }
  path = path.replace(/^\/+/, "");
  if (!path || path.endsWith("/")) path = `${path}index.html`;
  const exact = files.filter((file) => file === path);
  if (exact.length) return exact;
  const matches = files.filter((file) => file.endsWith(`/${path}`));
  // Ambiguous short names like index.js would tie every test to every copy of them.
  return matches.length <= 3 ? matches : [];
}

/** Starts recording a test; the returned function stops and writes what it ran. */
export async function startRecording(page: Page): Promise<(title: string) => Promise<void>> {
  const listFile = process.env[RECORD_ENV];
  if (!listFile || !existsSync(listFile)) return async () => {};
  const list = JSON.parse(readFileSync(listFile, "utf8")) as FilesList;
  const loaded = new Set<string>();
  const onResponse = (response: { url(): string }) => loaded.add(response.url());
  page.on("response", onResponse);
  let precise = false;
  try {
    await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
    precise = true;
  } catch {}

  return async (title) => {
    page.off("response", onResponse);
    const scripts = precise ? await page.coverage.stopJSCoverage().catch(() => []) : [];
    const files: Record<string, FileUse> = {};
    const disk = new Map<string, Buffer | undefined>();
    const read = (file: string) => {
      if (!disk.has(file)) {
        const path = join(list.root, file);
        disk.set(file, existsSync(path) ? readFileSync(path) : undefined);
      }
      return disk.get(file);
    };
    for (const script of scripts) {
      for (const file of filesFor(script.url, list.root, list.files)) {
        const content = read(file);
        if (!content) continue;
        const same = script.source !== undefined && script.source === content.toString("utf8");
        const lines = same ? executedLines(script.source!, script.functions) : undefined;
        files[file] = { blob: blobId(content), ...(lines ? { lines } : {}) };
      }
    }
    for (const url of loaded) {
      for (const file of filesFor(url, list.root, list.files)) {
        const content = read(file);
        if (content && !files[file]) files[file] = { blob: blobId(content) };
      }
    }
    const use: TestUse = { title, files };
    mkdirSync(list.parts, { recursive: true });
    writeFileSync(
      join(list.parts, `${createHash("sha1").update(title).digest("hex").slice(0, 16)}.json`),
      JSON.stringify(use),
    );
  };
}
