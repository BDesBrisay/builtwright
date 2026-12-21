import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { slug } from "../context.js";
import { SPEC_START } from "../spec.js";
import { scopeOf, TODO_MARK, unverified, WORKLOG_DIR } from "./check.js";
import { changesSince, git } from "./git.js";
import { type Project, readSettings, shown, UserError } from "./project.js";

export const ROADMAP_FILE = "ROADMAP.md";
const RECENT_ENTRIES = 5;

/** `2026-12-10T01:20` in UTC, so entries from different machines sort in order. */
const now = () => new Date().toISOString().slice(0, 16);

/** A work-log entry. Each is its own file, so agents on different branches never conflict. */
export function entryFor(
  title: string,
  { note, branch, at = now() }: { note?: string; branch?: string; at?: string },
) {
  const [date, time] = at.split("T") as [string, string];
  return {
    file: `${date}-${time.replace(":", "")}-${slug(title)}.md`,
    content: `# ${title}

_${date} ${time} UTC${branch ? ` on \`${branch}\`` : ""}_

${note?.trim() || `${TODO_MARK}: What changed and why, what you tried that didn't work, and what's left to do. -->`}
`,
  };
}

/**
 * With no `--note`, a title of several sentences is a title and its note: the first sentence
 * heads the entry and the rest says what changed.
 */
export function splitTitle(text: string): { title: string; note?: string } {
  const end = /[.!?]\s+(?=[A-Z`'"])/.exec(text);
  if (!end) return { title: text };
  return { title: text.slice(0, end.index).trim(), note: text.slice(end.index + 1).trim() };
}

/** `builtwright log`: starts a work-log entry and returns its path. */
export function log(root: string, title: string, note?: string): string {
  if (!title.trim()) {
    throw new UserError(
      'Say what you did: npx builtwright log "Add search" [--note "Why, and what\'s left"]',
    );
  }
  const branch = git(root, ["branch", "--show-current"])?.trim();
  const parts = note === undefined ? splitTitle(title.trim()) : { title: title.trim(), note };
  const entry = entryFor(parts.title, { note: parts.note, branch });
  const path = join(root, WORKLOG_DIR, entry.file);
  if (existsSync(path)) throw new UserError(`${shown(path)} already exists. Edit it instead.`);
  mkdirSync(join(root, WORKLOG_DIR), { recursive: true });
  writeFileSync(path, entry.content);
  return path;
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim() : undefined);

/** The newest entries first. */
function recentEntries(root: string): string[] {
  const dir = join(root, WORKLOG_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .reverse()
    .slice(0, RECENT_ENTRIES)
    .map((name) => read(join(dir, name)) ?? "");
}

/** Headings move down a level, so each document nests under the handoff's own. */
const nested = (markdown: string) => markdown.replace(/^(#{1,5} )/gm, "#$1");

function rightNow(project: Project): string[] {
  const changes = changesSince(project.root);
  const lines: string[] = [];
  if (changes) {
    const branch = git(project.root, ["branch", "--show-current"])?.trim() || "a detached commit";
    const dirty = (git(project.root, ["status", "--porcelain"]) ?? "").split("\n").filter(Boolean);
    const ahead = changes.base
      ? Number(git(project.root, ["rev-list", "--count", `${changes.base.sha}..HEAD`]))
      : 0;
    lines.push(
      `- On \`${branch}\`${changes.base && changes.base.ref !== branch ? `, ${ahead} commit${ahead === 1 ? "" : "s"} ahead of \`${changes.base.ref}\`` : ""}.`,
    );
    lines.push(
      dirty.length
        ? `- Uncommitted: ${dirty
            .slice(0, 10)
            .map((line) => `\`${line.slice(3)}\``)
            .join(", ")}${dirty.length > 10 ? ` and ${dirty.length - 10} more` : ""}.`
        : "- Nothing uncommitted.",
    );
  }
  const settings = readSettings(project);
  if (!settings) lines.push("- The flows haven't run on this machine yet.");
  else {
    const scope = scopeOf(settings, changes);
    const changed = scope.appFiles.length + scope.flowFiles.length > 0;
    lines.push(
      changed
        ? `- ${unverified(project, scope) ?? "The last flow run passed, and covers every change."}`
        : "- No app or flow changes to verify.",
    );
  }
  return lines;
}

/**
 * `builtwright status`: everything an agent needs to pick the project up where the last one left
 * it. It only reads files and git, so it's quick enough to run at the start of every session.
 */
export function status(project: Project): string {
  const productFile = readSettings(project)?.product ?? join(project.root, "PRODUCT.md");
  const product = read(productFile)?.split(SPEC_START)[0]?.trim();
  const roadmap = read(join(project.root, ROADMAP_FILE));
  const entries = recentEntries(project.root);
  return `${[
    `# Where ${basename(project.root)} stands`,
    ["## Right now", "", ...rightNow(project)].join("\n"),
    roadmap ? nested(roadmap) : `No ${ROADMAP_FILE} yet. \`npx builtwright init\` adds one.`,
    "## Recent work",
    entries.length
      ? entries.map((entry) => nested(nested(entry))).join("\n\n")
      : 'Nothing logged yet. Add the first entry with `npx builtwright log "<what you did>"`.',
    product ? nested(product) : `No ${shown(productFile)} yet.`,
    `The Behavior section of \`${shown(productFile)}\` lists everything the flows prove.`,
  ].join("\n\n")}\n`;
}
