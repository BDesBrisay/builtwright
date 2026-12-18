import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type FilesList, type LineRanges, PARTS_DIR, type TestUse } from "../coverage.js";
import { toPosix, writeIfChanged } from "../discover.js";
import type { FlowMeta } from "../meta.js";
import type { FlowReport } from "../report/types.js";
import { git } from "./git.js";
import { matchesAny } from "./glob.js";

/**
 * Affected-only runs. Every run records what each test ran (see `coverage.ts`). The next run
 * compares the code with what was recorded and picks the tests whose recorded lines changed, the
 * tests that failed or were skipped last time, new tests, and each one's parent test. When it
 * can't tell what a change touches, it runs everything.
 */

const DIR = "affected";
const MAP_FILE = "map.json";
const LIST_FILE = "files.json";
/** Changes to these can affect any test. */
const EVERYTHING = [
  "builtwright.config.*",
  "playwright.config.*",
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock*",
];

export type AffectedMap = {
  tests: Record<string, TestUse["files"]>;
  /** Every file's blob when the map was last updated. */
  snapshot: Record<string, string>;
  /** Tests whose last result was a failure. */
  failing: string[];
  /** Tests a run picked but didn't get to, such as `@slow` ones in a quick run. */
  pending: string[];
  /** The app's built scripts with no source map that tests loaded lately, newest last. */
  built?: string[];
};

export type Selection =
  | { all: true; reason: string }
  | { all: false; titles: string[]; reasons: string[]; total: number };

type Settings = {
  root: string;
  flowsDir: string;
  product: string;
  coverage: { include: string[]; exclude: string[] };
  baseURL?: string;
};

const lines = (text: string | undefined) => (text ?? "").split("\n").filter(Boolean);
const mapPath = (work: string) => join(work, DIR, MAP_FILE);

export function readMap(work: string): AffectedMap | undefined {
  try {
    return JSON.parse(readFileSync(mapPath(work), "utf8"));
  } catch {
    return undefined;
  }
}

/** Every file in the project and its blob id: git's index, rehashing only what changed since. */
export function currentBlobs(root: string): Record<string, string> {
  const blobs: Record<string, string> = {};
  for (const line of lines(git(root, ["ls-files", "-s", "--", "."]))) {
    const match = line.match(/^\d+ ([0-9a-f]+) \d\t(.+)$/);
    if (match) blobs[match[2]!] = match[1]!;
  }
  const changed = lines(git(root, ["ls-files", "-m", "-o", "-d", "--exclude-standard", "--", "."]));
  const present = changed.filter((file) => existsSync(join(root, file)));
  for (const file of changed) delete blobs[file];
  if (present.length) {
    const hashes = lines(git(root, ["hash-object", "--stdin-paths"], present.join("\n")));
    present.forEach((file, i) => {
      if (hashes[i]) blobs[file] = hashes[i]!;
    });
  }
  return blobs;
}

/** A short hash of the app's code: checkpoints are only reused while it's the same. */
export function codeVersion(settings: Settings, blobs: Record<string, string>): string {
  const hash = createHash("sha1");
  for (const file of Object.keys(blobs).sort()) {
    if (isApp(settings, file)) hash.update(`${file}\0${blobs[file]}\0`);
  }
  return hash.digest("hex").slice(0, 16);
}

const isApp = (settings: Settings, file: string) =>
  matchesAny(file, settings.coverage.include) && !matchesAny(file, settings.coverage.exclude);

/** Writes the list of files workers record against, and returns the env that turns recording on. */
export function prepareRecording(work: string, root: string, blobs: Record<string, string>) {
  const dir = join(work, DIR);
  rmSync(join(dir, PARTS_DIR), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const list: FilesList = { root, files: Object.keys(blobs), parts: join(dir, PARTS_DIR) };
  writeFileSync(join(dir, LIST_FILE), JSON.stringify(list));
  return join(dir, LIST_FILE);
}

/** A whole new function or method: nothing runs it until other code calls it, which is its own change. */
const DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\b|(?:static\s+|get\s+|set\s+|async\s+|\*\s*)*(?!(?:if|for|while|switch|catch|with|return|function)\b)#?[\w$]+\s*\([^)]*\)\s*\{|(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>))/;

export function isNewFunction(added: readonly string[]): boolean {
  const code = added.map((line) => line.trim()).filter((line) => line && !/^(?:\/\/|\/\*|\*)/.test(line));
  if (!code.length || !DECLARATION.test(code[0]!)) return false;
  let depth = 0;
  for (const line of code) {
    for (const char of line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "")) {
      if (char === "{") depth++;
      else if (char === "}" && --depth < 0) return false;
    }
  }
  return depth === 0 && /[};]\s*,?$/.test(code.at(-1)!);
}

/**
 * The old lines a diff between two blobs touches. An insertion touches the lines around it,
 * unless what it adds is a whole new function, which nothing runs until a call to it is added.
 */
export function changedLines(diff: string): LineRanges {
  const ranges: LineRanges = [];
  const hunks = diff.split(/^(?=@@ )/m).filter((hunk) => hunk.startsWith("@@ "));
  for (const hunk of hunks) {
    const match = hunk.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/)!;
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count) {
      ranges.push([start, start + count - 1]);
      continue;
    }
    const added = hunk
      .split("\n")
      .slice(1)
      .filter((line) => line.startsWith("+"))
      .map((line) => line.slice(1));
    if (!isNewFunction(added)) ranges.push([Math.max(1, start), start + 1]);
  }
  return ranges;
}

const overlaps = (a: LineRanges, b: LineRanges) =>
  a.some(([from, to]) => b.some(([start, end]) => from <= end && start <= to));

/** A server script's path from the project's root, for messages. */
function shortPath(root: string, url: string) {
  try {
    const path = fileURLToPath(url);
    for (const base of [root, realpathSync(root)]) {
      const rel = relative(base, path);
      if (!rel.startsWith("..")) return toPosix(rel);
    }
    return path;
  } catch {
    return url;
  }
}

/** Each test's title: its flow's id, with the subject in brackets. */
export const titlesOf = (flow: FlowMeta) =>
  flow.subjects.length ? flow.subjects.map((s) => `${flow.id} [${s.name}]`) : [flow.id];

/** The tests to run for what changed since the map was recorded. */
export function selectAffected(
  settings: Settings,
  work: string,
  flows: readonly FlowMeta[],
  blobs: Record<string, string>,
): Selection {
  const map = readMap(work);
  if (!map || !Object.keys(map.tests).length) {
    return { all: true, reason: "no test has recorded what it runs yet (this run records it)" };
  }
  const root = settings.root;
  const flowsDir = toPosix(relative(root, settings.flowsDir));
  const product = toPosix(relative(root, settings.product));
  // Changed since the last run, or since a test that hasn't run since recorded it.
  const recorded = Object.values(map.tests).flatMap((files) => Object.entries(files));
  const changed = [
    ...new Set([
      ...[...new Set([...Object.keys(blobs), ...Object.keys(map.snapshot)])].filter(
        (file) => blobs[file] !== map.snapshot[file],
      ),
      ...recorded.filter(([file, use]) => blobs[file] !== use.blob).map(([file]) => file),
    ]),
  ];
  const everything = changed.find((file) => matchesAny(file, EVERYTHING));
  if (everything) return { all: true, reason: `${everything} changed` };

  const titles = flows.flatMap(titlesOf);
  const picked = new Map<string, string>();
  const pick = (title: string, reason: string) => {
    if (titles.includes(title) && !picked.has(title)) picked.set(title, reason);
  };
  const subtree = (ids: Iterable<string>, reason: string) => {
    for (const id of ids) {
      for (const flow of flows.filter((f) => f.id === id || f.id.startsWith(`${id}/`))) {
        for (const title of titlesOf(flow)) pick(title, reason);
      }
    }
  };

  // Flow files, and the helpers in the flows folder that flow files import.
  const flowChanges = changed.filter((file) => file.startsWith(`${flowsDir}/`));
  const byFile = new Map(flows.map((flow) => [flow.file, flow]));
  subtree(
    flowChanges.flatMap((file) => (byFile.has(file) ? [byFile.get(file)!.id] : [])),
    "its flow changed",
  );
  const helpers = flowChanges.filter((file) => !byFile.has(file));
  if (helpers.length) {
    const names = helpers.map((file) =>
      file
        .split("/")
        .at(-1)!
        .replace(/\.[^.]+$/, ""),
    );
    const users = flows.filter((flow) => {
      const path = join(root, flow.file);
      const source = existsSync(path) ? readFileSync(path, "utf8") : "";
      return names.some((name) => new RegExp(`from\\s+["'][^"']*\\b${name}(?:\\.[a-z]+)?["']`).test(source));
    });
    subtree(
      users.map((flow) => flow.id),
      `a flow helper changed`,
    );
  }

  // App files: tests whose recorded lines changed.
  const diffs = new Map<string, LineRanges | undefined>();
  const unmapped: string[] = [];
  for (const file of changed.filter((f) => !f.startsWith(`${flowsDir}/`) && f !== product)) {
    // Only tests that still exist: a renamed or removed flow's record says nothing about this run.
    const users = Object.entries(map.tests).filter(([title, files]) => files[file] && titles.includes(title));
    if (!users.length) {
      if (map.snapshot[file] && isApp(settings, file)) unmapped.push(file);
      continue;
    }
    for (const [title, files] of users) {
      const use = files[file]!;
      if (use.blob === blobs[file]) continue;
      if (!use.lines || !blobs[file]) {
        pick(title, `it loads ${file}, which changed`);
        continue;
      }
      const key = `${use.blob}..${blobs[file]}`;
      if (!diffs.has(key)) diffs.set(key, diffLines(root, use.blob, file));
      const touched = diffs.get(key);
      if (!touched || overlaps(touched, use.lines)) pick(title, `it runs changed lines of ${file}`);
    }
  }

  // App files no test loads in the browser, such as server code: flows that say they cover them.
  for (const file of unmapped) {
    const covering = flows.filter((flow) => flow.covers.length && matchesAny(file, flow.covers));
    if (!covering.length) {
      const serverBundle = map.built?.filter((url) => url.startsWith("file:")).at(-1);
      const pageBundle = map.built?.filter((url) => !url.startsWith("file:")).at(-1);
      return {
        all: true,
        reason: serverBundle
          ? `${file} changed, and no test's requests run it. The server runs built code with no source map (${shortPath(root, serverBundle)}), so the run can't see which source it came from. If ${file} is part of it, turn source maps on in the server build (Vite, SvelteKit, React Router: \`build: { sourcemap: true }\`; Next with webpack: \`experimental: { serverSourceMaps: true }\`); if not, add it to the \`covers\` of the flows that exercise it`
          : pageBundle
            ? `${file} changed, and no test loads it in the browser. The page runs built scripts with no source map (${pageBundle.replace(/^https?:\/\/[^/]+/, "")}), so the run can't see which source they came from. If ${file} is part of them, turn source maps on in the build (Vite: \`build: { sourcemap: true }\`, or "hidden"); if not, add it to the \`covers\` of the flows that exercise it`
            : `${file} changed, and no test loads it in the browser. Add it to the \`covers\` of the flows that exercise it, and later runs can pick just those${settings.baseURL?.includes("{port}") ? "" : ". A Node server can tell instead: put {port} in app.url, so each worker starts its own copy and runs see which of its lines each test runs"}`,
      };
    }
    subtree(
      covering.map((flow) => flow.id),
      `it covers ${file}`,
    );
  }

  for (const title of map.failing) pick(title, "it failed last time");
  for (const title of map.pending) pick(title, "it was skipped last time");
  for (const title of titles) if (!map.tests[title]) pick(title, "it hasn't run yet");

  // One level up: each picked test's parent, so the step it starts from is checked on its own.
  const byId = new Map(flows.map((flow) => [flow.id, flow]));
  for (const title of [...picked.keys()]) {
    const [id, subject] = title.match(/^(\S+?)(?: \[(.+)\])?$/)!.slice(1) as [string, string | undefined];
    const parent = byId.get(byId.get(id)?.parent ?? "");
    if (!parent) continue;
    const parentTitles = titlesOf(parent);
    const same = parentTitles.find((t) => t === `${parent.id} [${subject}]`);
    for (const t of same ? [same] : parentTitles.filter((t) => !t.includes("[")))
      pick(t, "a test under it is affected");
  }

  const reasons = new Map<string, number>();
  for (const reason of picked.values()) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  return {
    all: false,
    titles: titles.filter((title) => picked.has(title)),
    reasons: [...reasons].map(([reason, count]) => `${count} because ${reason}`),
    total: titles.length,
  };
}

/** The old lines that differ between a stored blob and the file now; undefined if the blob is gone. */
function diffLines(root: string, blob: string, file: string): LineRanges | undefined {
  if (git(root, ["cat-file", "-e", blob]) === undefined) return undefined;
  const now = git(root, ["hash-object", "-w", "--", file])?.trim();
  if (!now) return undefined;
  const diff = git(root, ["diff", "-U0", "--no-color", blob, now]);
  return diff === undefined ? undefined : changedLines(diff);
}

/** After a run: what each test ran, the blobs to diff against next time, and what still needs a run. */
export function recordRun(
  work: string,
  root: string,
  blobs: Record<string, string>,
  report: FlowReport | undefined,
  selected: readonly string[] | undefined,
): void {
  const map: AffectedMap = readMap(work) ?? { tests: {}, snapshot: {}, failing: [], pending: [] };
  const parts = join(work, DIR, PARTS_DIR);
  const recorded: Record<string, string> = {};
  const built: string[] = [];
  if (existsSync(parts)) {
    for (const name of readdirSync(parts)) {
      const use = JSON.parse(readFileSync(join(parts, name), "utf8")) as TestUse;
      map.tests[use.title] = use.files;
      built.push(...(use.built ?? []));
      for (const [file, { blob }] of Object.entries(use.files)) recorded[file] = blob;
    }
    rmSync(parts, { recursive: true, force: true });
  }
  // Keep the content each test ran in git's object store, so the next run can diff against it.
  const files = Object.keys(recorded).filter((file) => existsSync(join(root, file)));
  if (files.length) git(root, ["hash-object", "-w", "--stdin-paths"], files.join("\n"));

  const ran = (report?.flows ?? []).filter((flow) => flow.outcome !== "skipped");
  const failed = new Set(ran.filter((flow) => flow.outcome === "unexpected").map((flow) => flow.title));
  const ranTitles = new Set(ran.map((flow) => flow.title));
  map.failing = [...new Set([...map.failing.filter((t) => !ranTitles.has(t)), ...failed])];
  map.pending = [...new Set([...map.pending, ...(selected ?? [])])].filter((t) => !ranTitles.has(t));
  map.snapshot = blobs;
  if (built.length) map.built = [...new Set([...(map.built ?? []), ...built].reverse())].reverse().slice(-5);
  writeIfChanged(mapPath(work), `${JSON.stringify(map)}\n`);
}
