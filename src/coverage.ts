import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, BrowserType, Page, Response } from "@playwright/test";
import { type ServerScript, sameSource } from "./app.js";

/**
 * What each test runs, recorded while `builtwright run` runs it, so the next run can pick only
 * the tests a change can affect. In Chromium it records which lines of each script ran; for
 * anything else the page loads (other browsers, CSS, HTML, scripts the dev server transforms) it
 * records the whole file. A built script with a source map counts as the sources it came from, line by
 * line where the map carries their content.
 */

/** Set by `builtwright run`: the app files to watch for, as a JSON file. Without it, nothing is recorded. */
export const RECORD_ENV = "BUILTWRIGHT_RECORD";
export const PARTS_DIR = "parts";

/**
 * The worker's own copy of the app, when it records its server code: what starting it ran, and
 * how to take what ran since the last take. Set by the `app` fixture.
 */
export const server: { startup: ServerScript[]; take?: () => Promise<ServerScript[]> } = { startup: [] };

export type FilesList = { root: string; files: string[]; parts: string };
/** Inclusive, 1-based line ranges. */
export type LineRanges = [number, number][];
/** Per file: the content's git blob id, and the lines that ran, or none for "the whole file". */
export type FileUse = { blob: string; lines?: LineRanges };
/** `built`: the app's own scripts that map to no project file and have no source map. */
export type TestUse = { title: string; files: Record<string, FileUse>; built?: string[] };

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
function paint(length: number, functions: readonly V8Function[]): Uint8Array {
  const ran = new Uint8Array(length);
  for (const fn of functions) {
    for (const range of fn.ranges) ran.fill(range.count > 0 ? 1 : 0, range.startOffset, range.endOffset);
  }
  return ran;
}

export function executedLines(source: string, functions: readonly V8Function[]): LineRanges {
  const ran = paint(source.length, functions);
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

/**
 * What the app ran getting ready, less what a request runs every time: from `first`, what ran
 * through the request that found the app up, take out the code `again` (one more such request) ran.
 * What's left, like module set-up and the first request's compiling, ran once for every test. What
 * the request ran is a request's work, and counts for the tests whose own requests run it.
 */
export function withoutRepeats(first: ServerScript[], again: ServerScript[]): ServerScript[] {
  const end = (script: ServerScript) =>
    Math.max(0, ...script.functions.flatMap((fn) => fn.ranges.map((range) => range.endOffset)));
  // A script can run in several of the app's processes: what any of them ran again counts.
  const repeated = new Map<string, Uint8Array>();
  for (const script of again) {
    const ran = paint(end(script), script.functions);
    const seen = repeated.get(script.url) ?? new Uint8Array(0);
    const both = seen.length > ran.length ? seen : ran;
    for (const [i, value] of (both === seen ? ran : seen).entries()) both[i] ||= value;
    repeated.set(script.url, both);
  }
  return first.map((script) => {
    const repeat = repeated.get(script.url);
    if (!repeat) return script;
    const ran = paint(end(script), script.functions);
    const ranges = [{ startOffset: 0, endOffset: ran.length, count: 0 }];
    for (let i = 0; i < ran.length; i++) {
      if (!ran[i] || repeat[i]) continue;
      const from = i;
      while (i < ran.length && ran[i] && !repeat[i]) i++;
      ranges.push({ startOffset: from, endOffset: i, count: 1 });
    }
    return { ...script, functions: [{ ranges }] };
  });
}

const toRanges = (lines: Iterable<number>): LineRanges =>
  unionLines(
    [],
    [...lines].map((line): [number, number] => [line, line]),
  );

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A source map's `mappings`: per generated line, segments of [column, source, source line (0-based)]. */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let source = 0;
  let sourceLine = 0;
  for (const line of mappings.split(";")) {
    const segments: number[][] = [];
    let column = 0;
    for (const text of line.split(",")) {
      if (!text) continue;
      const fields: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of text) {
        const digit = BASE64.indexOf(char);
        if (digit < 0) return lines;
        value += (digit & 31) * 2 ** shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value % 2 ? -Math.floor(value / 2) : value / 2);
          value = 0;
          shift = 0;
        }
      }
      column += fields[0] ?? 0;
      if (fields.length < 4) {
        segments.push([column]);
        continue;
      }
      source += fields[1]!;
      sourceLine += fields[2]!;
      segments.push([column, source, sourceLine]);
    }
    lines.push(segments.sort((a, b) => a[0]! - b[0]!));
  }
  return lines;
}

/**
 * The source lines that ran, per source index, from V8's coverage of a built script and its source
 * map. A source line ran when any code mapped to it did.
 */
export function mappedLines(
  source: string,
  functions: readonly V8Function[],
  mappings: string,
): Map<number, LineRanges> {
  const ran = paint(source.length, functions);
  const used = new Map<number, Set<number>>();
  let start = 0;
  for (const segments of decodeMappings(mappings)) {
    if (start > source.length) break;
    const newline = source.indexOf("\n", start);
    const end = newline < 0 ? source.length : newline;
    segments.forEach((segment, i) => {
      if (segment.length < 3) return;
      const from = start + segment[0]!;
      const to = Math.min(end, start + (segments[i + 1]?.[0] ?? end - start));
      for (let at = from; at < to; at++) {
        if (ran[at] && !/\s/.test(source[at]!)) {
          if (!used.has(segment[1]!)) used.set(segment[1]!, new Set());
          used.get(segment[1]!)!.add(segment[2]! + 1);
          break;
        }
      }
    });
    start = end + 1;
  }
  return new Map([...used].map(([index, lines]) => [index, toRanges(lines)]));
}

export type SourceMap = {
  sources: (string | null)[];
  sourcesContent?: (string | null)[];
  sourceRoot?: string;
  mappings: string;
};

/** An index map: Turbopack's, for one, made of one map per module, each from a line and column on. */
type IndexMap = { sections: { offset: { line: number; column: number }; map?: unknown }[] };

const encodeVlq = (value: number) => {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = rest & 31;
    rest >>>= 5;
    if (rest) digit |= 32;
    out += BASE64[digit];
  } while (rest);
  return out;
};

/**
 * A source map from what a file holds: a plain map as it is, an index map joined into one. Only
 * the parts `run` reads are kept: each segment's column, source and source line.
 */
export function readMap(json: unknown): SourceMap | undefined {
  const plain = (map: unknown): map is SourceMap =>
    !!map && typeof (map as SourceMap).mappings === "string" && Array.isArray((map as SourceMap).sources);
  if (plain(json)) return json;
  const sections = (json as IndexMap | undefined)?.sections;
  if (!Array.isArray(sections)) return undefined;
  const sources: (string | null)[] = [];
  const sourcesContent: (string | null)[] = [];
  const lines: [number, number, number][][] = [];
  for (const { offset, map } of sections) {
    if (!plain(map) || !offset) continue;
    const base = sources.length;
    map.sources.forEach((source, index) => {
      sources.push(source && map.sourceRoot ? `${map.sourceRoot.replace(/\/?$/, "/")}${source}` : source);
      sourcesContent.push(map.sourcesContent?.[index] ?? null);
    });
    decodeMappings(map.mappings).forEach((segments, index) => {
      const line = offset.line + index;
      lines[line] ??= [];
      for (const segment of segments) {
        if (segment.length < 3) continue;
        const column = segment[0]! + (index === 0 ? offset.column : 0);
        lines[line].push([column, base + segment[1]!, segment[2]!]);
      }
    });
  }
  let source = 0;
  let sourceLine = 0;
  const mappings = Array.from(lines, (segments = []) => {
    let column = 0;
    return segments
      .sort((a, b) => a[0] - b[0])
      .map(([at, index, line]) => {
        const text = `${encodeVlq(at - column)}${encodeVlq(index - source)}${encodeVlq(line - sourceLine)}A`;
        column = at;
        source = index;
        sourceLine = line;
        return text;
      })
      .join(",");
  }).join(";");
  return { sources, sourcesContent, mappings };
}

const maps = new Map<string, Promise<SourceMap | undefined>>();

/** A server script's map, read once per version of its code: the runner keeps the code it was sent. */
const serverMaps = new Map<
  string,
  { source: string; found: Promise<{ map: SourceMap; url: string } | undefined> }
>();
const serverMapOf = (url: string, source: string) => {
  const known = serverMaps.get(url);
  if (known?.source === source) return known.found;
  const found = sourceMapOf(url, source);
  serverMaps.set(url, { source, found });
  return found;
};

/**
 * Whether the code Node ran is the file with its types blanked out, as Node's own TypeScript support
 * runs it: the same length and line breaks, plus only comments (Node's `sourceURL`) after it.
 */
export function linesUp(ran: string, file: string) {
  if (ran.length < file.length || !/^\s*(?:\/\/[^\n]*\s*)*$/.test(ran.slice(file.length))) return false;
  for (let at = file.indexOf("\n"); at >= 0; at = file.indexOf("\n", at + 1))
    if (ran[at] !== "\n") return false;
  for (let at = ran.indexOf("\n"); at >= 0 && at < file.length; at = ran.indexOf("\n", at + 1)) {
    if (file[at] !== "\n") return false;
  }
  return true;
}

const fetchMap = (url: string) => {
  if (!maps.has(url)) {
    maps.set(
      url,
      fetch(url, { signal: AbortSignal.timeout(5000) })
        .then((response) => (response.ok ? response.json() : undefined))
        .then(readMap)
        .catch(() => undefined),
    );
  }
  return maps.get(url)!;
};

/**
 * A script's source map and where it lives: inline in its `sourceMappingURL` comment, at the URL
 * the comment names, or next to the script as `<script>.map` (a "hidden" source map).
 */
export async function sourceMapOf(
  url: string,
  source: string,
): Promise<{ map: SourceMap; url: string } | undefined> {
  const at = source.lastIndexOf("sourceMappingURL=");
  const ref =
    at >= 0 && /\/[/*][#@]\s*$/.test(source.slice(Math.max(0, at - 8), at))
      ? source
          .slice(at + "sourceMappingURL=".length)
          .match(/^\S+/)?.[0]
          ?.replace(/\*\/$/, "")
      : undefined;
  if (ref?.startsWith("data:")) {
    const comma = ref.indexOf(",");
    const header = ref.slice(0, comma);
    const body = ref.slice(comma + 1);
    try {
      const text = header.endsWith(";base64")
        ? Buffer.from(body, "base64").toString("utf8")
        : decodeURIComponent(body);
      const map = readMap(JSON.parse(text));
      return map ? { map, url } : undefined;
    } catch {
      return undefined;
    }
  }
  let mapUrl: string;
  try {
    const name = new URL(url).pathname.split("/").at(-1)!;
    // A page's own inline scripts carry the page's URL: there's no `<page>.map` to look for.
    if (!ref && !/\.[cm]?js$/.test(name)) return undefined;
    mapUrl = new URL(ref ?? `${name}.map`, url).href;
  } catch {
    return undefined;
  }
  if (mapUrl.startsWith("file:") && url.startsWith("file:")) {
    // Server code built to disk, like Next's chunks: the map is a file beside it, read as it is now.
    try {
      const map = readMap(JSON.parse(readFileSync(fileURLToPath(mapUrl), "utf8")));
      return map ? { map, url: mapUrl } : undefined;
    } catch {
      return undefined;
    }
  }
  if (!/^https?:/.test(mapUrl)) return undefined;
  const map = await fetchMap(mapUrl);
  return map ? { map, url: mapUrl } : undefined;
}

/** The project file each of a source map's sources is, by its index. */
export function sourceFiles(
  map: SourceMap,
  mapUrl: string,
  root: string,
  files: readonly string[],
): Map<number, string> {
  const found = new Map<number, string>();
  const known = new Set(files);
  map.sources.forEach((source, index) => {
    if (!source) return;
    const path = `${map.sourceRoot ? `${map.sourceRoot.replace(/\/?$/, "/")}` : ""}${source}`;
    let file: string | undefined;
    if (path.startsWith("file://") || (isAbsolute(path) && !path.startsWith("/@fs/"))) {
      try {
        const absolute = path.startsWith("file://") ? fileURLToPath(path) : path;
        const inside = relative(root, absolute).split("\\").join("/");
        if (known.has(inside)) file = inside;
      } catch {}
    }
    if (!file && !isAbsolute(path) && mapUrl.startsWith("file:")) {
      // Server code: a source next to the script, as TypeScript's own maps name it.
      try {
        const inside = relative(root, fileURLToPath(new URL(path, mapUrl)))
          .split(sep)
          .join("/");
        if (known.has(inside)) file = inside;
      } catch {}
    }
    if (!file && /^[a-z][\w+.-]*:\/\//i.test(path) && !/^https?:/i.test(path)) {
      // Bundler schemes such as webpack:///./src/app.ts: the rest is relative to the project.
      const inside = path.replace(/^[a-z][\w+.-]*:\/\/+[^/]*\/?/i, "").replace(/^(?:\.\/)+/, "");
      if (known.has(inside)) file = inside;
    }
    if (!file) {
      try {
        const matches = filesFor(new URL(path, mapUrl).href, root, files);
        if (matches.length === 1) file = matches[0];
      } catch {}
    }
    if (file) found.set(index, file);
  });
  return found;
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
  /** Where the pages came from: scripts from there are the app's own. */
  readonly origins = new Set<string>();
  /** The pages themselves: a script at one of these URLs is inline in its HTML, not a bundle. */
  readonly documents = new Set<string>();
  private readonly pages = new Map<Page, { precise: boolean; onResponse: (r: Response) => void }>();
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
      onResponse: (response: Response) => {
        this.loaded.add(response.url());
        if (response.request().resourceType() === "document") {
          this.documents.add(response.url());
          try {
            this.origins.add(new URL(response.url()).origin);
          } catch {}
        }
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

const isOwn = (url: string, origins: ReadonlySet<string>) => {
  try {
    return origins.has(new URL(url).origin);
  } catch {
    return false;
  }
};

/** A built server script's code, when the file on disk is still what Node ran. */
function builtSource(script: ServerScript) {
  try {
    const text = readFileSync(fileURLToPath(script.url), "utf8");
    return script.length === undefined || script.length === text.length ? text : undefined;
  } catch {
    return undefined;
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
  // Whatever ran between tests isn't this test's.
  await server.take?.();

  return async (title) => {
    await recorder.stop();
    const serverScripts = server.take ? [...server.startup, ...(await server.take())] : [];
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
    const built = new Set<string>();
    const ran = (file: string, lines: LineRanges) => {
      const content = read(file)!;
      files[file] = { blob: blobId(content), lines: unionLines(files[file]?.lines ?? [], lines) };
    };
    /** Records the sources a script's map names, line by line. False when it names no project file. */
    const mapped = (
      source: string,
      functions: readonly V8Function[],
      found: { map: SourceMap; url: string },
      root: string,
      /** A file known to be what the map was made from, when the map leaves its content out. */
      known?: string,
    ) => {
      const sources = sourceFiles(found.map, found.url, root, list.files);
      if (!sources.size) return false;
      const lines = mappedLines(source, functions, found.map.mappings);
      for (const [index, file] of sources) {
        if (!read(file)) continue;
        const content = found.map.sourcesContent?.[index];
        const current =
          typeof content === "string" ? content === read(file)!.toString("utf8") : file === known;
        if (!current) whole.add(file);
        ran(file, lines.get(index) ?? []);
      }
      return true;
    };
    for (const script of recorder.scripts) {
      const direct = filesFor(script.url, list.root, list.files).filter((file) => read(file));
      const same = direct.filter((file) => script.source === read(file)!.toString("utf8"));
      if (same.length) {
        for (const file of same) ran(file, executedLines(script.source!, script.functions));
        continue;
      }
      // Built or transformed: the source map says which sources it holds and which of their lines ran.
      const found = script.source === undefined ? undefined : await sourceMapOf(script.url, script.source);
      if (found && mapped(script.source!, script.functions, found, list.root)) continue;
      // A map that names none of the project's files: the framework's own code, like Next's runtime.
      if (found && !direct.length) continue;
      for (const file of direct) {
        whole.add(file);
        ran(file, []);
      }
      if (!direct.length && isOwn(script.url, recorder.origins) && !recorder.documents.has(script.url)) {
        built.add(script.url);
      }
    }
    // Server code, from the app's Node processes: lines where the file on disk is what Node ran,
    // or what the source map of the code Node ran says (TypeScript through a loader such as tsx).
    const realRoot = serverScripts.length ? realpathSync(list.root) : list.root;
    for (const script of serverScripts) {
      if (script.unmapped) {
        built.add(script.url);
        continue;
      }
      const file = relative(realRoot, fileURLToPath(script.url)).split(sep).join("/");
      if (!list.files.includes(file)) {
        // Built from project files, like Next's server chunks: its source map says which.
        const source = script.source ?? builtSource(script);
        const found = source === undefined ? undefined : await serverMapOf(script.url, source);
        if (found) mapped(source!, script.functions, found, realRoot);
        continue;
      }
      if (!read(file)) continue;
      const content = read(file)!.toString("utf8");
      if (sameSource(script, content)) {
        ran(file, executedLines(content, script.functions));
        continue;
      }
      if (script.source !== undefined) {
        const found = await serverMapOf(script.url, script.source);
        const unchanged = script.disk === createHash("sha1").update(content).digest("hex");
        if (found && mapped(script.source, script.functions, found, realRoot, unchanged ? file : undefined)) {
          continue;
        }
        // Types turned into spaces (Node's own TypeScript support): the code lines up with the file.
        if (linesUp(script.source, content)) {
          ran(file, executedLines(script.source.slice(0, content.length), script.functions));
          continue;
        }
      }
      whole.add(file);
      ran(file, []);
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
    const use: TestUse = { title, files, ...(built.size ? { built: [...built] } : {}) };
    mkdirSync(list.parts, { recursive: true });
    writeFileSync(
      join(list.parts, `${createHash("sha1").update(title).digest("hex").slice(0, 16)}.json`),
      JSON.stringify(use),
    );
  };
}
