import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { Browser, BrowserContext, BrowserType, Page } from "@playwright/test";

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

/** Joins two sets of line ranges. */
export function unionLines(a: LineRanges, b: LineRanges): LineRanges {
  const merged: LineRanges = [];
  for (const [from, to] of [...a, ...b].sort((x, y) => x[0] - y[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

type Script = { url: string; source?: string; functions: V8Function[] };
type Patched = { target: object; key: string; own: boolean; original: unknown };

/**
 * Watches every page a test opens: the fixture's page, tabs it opens, and pages in contexts and
 * browsers the test makes itself, such as with `browser.newContext()` or `chromium.launch()`.
 * Each page's scripts are collected before it closes, so a reload or a closed context loses nothing.
 */
class Recorder {
  readonly scripts: Script[] = [];
  readonly loaded = new Set<string>();
  /** Pages whose scripts V8 coverage doesn't see: their files count as wholly used. */
  readonly imprecise = new Set<string>();
  private readonly pages = new Map<Page, { precise: boolean; onResponse: (r: { url(): string }) => void }>();
  private readonly contexts = new Set<BrowserContext>();
  private readonly browsers = new Set<Browser>();
  private readonly patched: Patched[] = [];
  private readonly offs: (() => void)[] = [];

  /** Replaces a method on one object until the recording stops. */
  private wrap<T extends object>(
    target: T,
    key: string,
    wrapper: (original: (...args: never[]) => unknown) => unknown,
  ) {
    const record = target as Record<string, unknown>;
    const original = record[key];
    if (typeof original !== "function") return;
    this.patched.push({ target, key, own: Object.hasOwn(record, key), original });
    record[key] = wrapper(original.bind(target) as (...args: never[]) => unknown);
  }

  async page(page: Page) {
    if (this.pages.has(page)) return;
    const entry = {
      precise: true,
      onResponse: (response: { url(): string }) => {
        this.loaded.add(response.url());
        if (!entry.precise) this.imprecise.add(response.url());
      },
    };
    this.pages.set(page, entry);
    page.on("response", entry.onResponse);
    page.once("close", () => this.forget(page));
    this.wrap(page, "close", (close) => async (...args: never[]) => {
      await this.collect(page);
      return close(...args);
    });
    try {
      await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
    } catch {
      entry.precise = false;
    }
  }

  context(context: BrowserContext) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    const onPage = (page: Page) => void this.page(page);
    context.on("page", onPage);
    this.offs.push(() => context.off("page", onPage));
    this.wrap(context, "newPage", (newPage) => async (...args: never[]) => {
      const page = (await newPage(...args)) as Page;
      await this.page(page);
      return page;
    });
    this.wrap(context, "close", (close) => async (...args: never[]) => {
      await Promise.all(context.pages().map((page) => this.collect(page)));
      return close(...args);
    });
  }

  browser(browser: Browser) {
    if (this.browsers.has(browser)) return;
    this.browsers.add(browser);
    for (const context of browser.contexts()) this.context(context);
    this.wrap(browser, "newContext", (newContext) => async (...args: never[]) => {
      const context = (await newContext(...args)) as BrowserContext;
      this.context(context);
      return context;
    });
    this.wrap(browser, "newPage", (newPage) => async (...args: never[]) => {
      const page = (await newPage(...args)) as Page;
      this.context(page.context());
      await this.page(page);
      return page;
    });
    this.wrap(browser, "close", (close) => async (...args: never[]) => {
      await Promise.all(
        browser
          .contexts()
          .flatMap((c) => c.pages())
          .map((page) => this.collect(page)),
      );
      return close(...args);
    });
  }

  /** Browsers the test launches or connects to itself. */
  launchers(types: readonly BrowserType[]) {
    for (const type of types) {
      for (const key of ["launch", "connect", "connectOverCDP"]) {
        this.wrap(type, key, (launch) => async (...args: never[]) => {
          const browser = (await launch(...args)) as Browser;
          this.browser(browser);
          return browser;
        });
      }
      this.wrap(type, "launchPersistentContext", (launch) => async (...args: never[]) => {
        const context = (await launch(...args)) as BrowserContext;
        this.context(context);
        for (const page of context.pages()) await this.page(page);
        return context;
      });
    }
  }

  private forget(page: Page) {
    const entry = this.pages.get(page);
    if (entry) page.off("response", entry.onResponse);
    this.pages.delete(page);
  }

  private async collect(page: Page) {
    const entry = this.pages.get(page);
    if (!entry) return;
    this.forget(page);
    if (entry.precise) this.scripts.push(...(await page.coverage.stopJSCoverage().catch(() => [])));
  }

  async stop() {
    await Promise.all([...this.pages.keys()].map((page) => this.collect(page)));
    for (const off of this.offs) off();
    for (const { target, key, own, original } of this.patched.reverse()) {
      const record = target as Record<string, unknown>;
      if (own) record[key] = original;
      else delete record[key];
    }
  }
}

/** Starts recording a test; the returned function stops and writes what it ran. */
export async function startRecording(
  page: Page,
  launchers: readonly BrowserType[] = [],
): Promise<(title: string) => Promise<void>> {
  const listFile = process.env[RECORD_ENV];
  if (!listFile || !existsSync(listFile)) return async () => {};
  const list = JSON.parse(readFileSync(listFile, "utf8")) as FilesList;
  const recorder = new Recorder();
  const browser = page.context().browser();
  if (browser) recorder.browser(browser);
  recorder.context(page.context());
  await recorder.page(page);
  recorder.launchers(launchers);

  return async (title) => {
    await recorder.stop();
    const files: Record<string, FileUse> = {};
    const disk = new Map<string, Buffer | undefined>();
    const read = (file: string) => {
      if (!disk.has(file)) {
        const path = join(list.root, file);
        disk.set(file, existsSync(path) ? readFileSync(path) : undefined);
      }
      return disk.get(file);
    };
    // A script can load many times, on reloads and in other pages: the lines that ran add up.
    const whole = new Set<string>();
    for (const script of recorder.scripts) {
      for (const file of filesFor(script.url, list.root, list.files)) {
        const content = read(file);
        if (!content) continue;
        const same = script.source !== undefined && script.source === content.toString("utf8");
        if (!same) whole.add(file);
        const lines = same ? executedLines(script.source!, script.functions) : [];
        const before = files[file]?.lines ?? [];
        files[file] = { blob: blobId(content), lines: unionLines(before, lines) };
      }
    }
    for (const url of recorder.loaded) {
      for (const file of filesFor(url, list.root, list.files)) {
        if (!read(file)) continue;
        if (!files[file] || recorder.imprecise.has(url)) whole.add(file);
      }
    }
    for (const file of whole) {
      const content = read(file);
      if (content) files[file] = { blob: blobId(content) };
    }
    const use: TestUse = { title, files };
    mkdirSync(list.parts, { recursive: true });
    writeFileSync(
      join(list.parts, `${createHash("sha1").update(title).digest("hex").slice(0, 16)}.json`),
      JSON.stringify(use),
    );
  };
}
