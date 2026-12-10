import type { FlowMeta } from "./meta.js";

export const SPEC_START = "<!-- proofwright:behavior:start -->";
export const SPEC_END = "<!-- proofwright:behavior:end -->";

function treeLines(flows: readonly FlowMeta[]): string[] {
  const children = new Map<string | undefined, FlowMeta[]>();
  for (const flow of flows) children.set(flow.parent, [...(children.get(flow.parent) ?? []), flow]);
  const lines: string[] = [];
  const walk = (flow: FlowMeta, prefix: string, last: boolean, root: boolean) => {
    const name = flow.parent ? flow.id.slice(flow.parent.length + 1) : flow.id;
    lines.push(`${root ? "" : `${prefix}${last ? "└─ " : "├─ "}`}${name}  ${flow.title}`);
    const kids = children.get(flow.id) ?? [];
    const next = root ? "" : `${prefix}${last ? "   " : "│  "}`;
    kids.forEach((kid, i) => {
      walk(kid, next, i === kids.length - 1, false);
    });
  };
  for (const root of children.get(undefined) ?? []) walk(root, "", true, true);
  return lines;
}

/**
 * The generated "Behavior" section: every flow, what it starts from, and the checks that prove
 * it. It changes exactly when intended behavior changes, so the diff is the review.
 */
export function renderSpec(flows: readonly FlowMeta[]): string {
  const lines = [
    SPEC_START,
    "",
    "## Behavior",
    "",
    "_Generated from the flows by `proofwright check`. Edit the flows, not this section._",
    "",
  ];
  if (!flows.length) {
    lines.push("No flows yet.", "", SPEC_END);
    return lines.join("\n");
  }
  if (flows.length > 1) lines.push("```", ...treeLines(flows), "```");
  for (const flow of flows) {
    if (lines.at(-1) !== "") lines.push("");
    lines.push(`### \`${flow.id}\`: ${flow.title}`, "");
    if (flow.description) lines.push(flow.description, "");
    const facts = [
      flow.parent ? `Starts from \`${flow.parent}\`.` : undefined,
      flow.subjects.length
        ? `Subjects: ${flow.subjects
            .map((s) => `\`${s.name}\`${s.expectFail ? ` (expected to fail: ${s.expectFail})` : ""}`)
            .join(", ")}.`
        : undefined,
      flow.tags.length ? `Tags: ${flow.tags.join(" ")}.` : undefined,
      flow.writes ? "Changes data." : undefined,
      flow.slow ? "Slow." : undefined,
    ].filter(Boolean);
    if (facts.length) lines.push(`_${facts.join(" ")}_`, "");
    if (flow.checks.length) lines.push(...flow.checks.map((check) => `- ${check}`));
    else lines.push("- _No checks yet: this flow only proves its steps don't throw._");
  }
  lines.push("", SPEC_END);
  return lines.join("\n");
}

/** Equal up to blank lines and trailing spaces, so a markdown formatter's touch-ups don't count as a change. */
export function sameSpec(a: string | undefined, b: string | undefined): boolean {
  const normal = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean)
      .join("\n");
  return a !== undefined && b !== undefined && normal(a) === normal(b);
}

/** The generated section of a product file, or undefined when it has none. */
export function extractSpec(product: string): string | undefined {
  const start = product.indexOf(SPEC_START);
  const end = product.indexOf(SPEC_END);
  return start < 0 || end < start ? undefined : product.slice(start, end + SPEC_END.length);
}

/** Replaces the generated section, or appends it. */
export function upsertSpec(product: string, spec: string): string {
  const current = extractSpec(product);
  if (current !== undefined) return product.replace(current, () => spec);
  return `${product.trimEnd()}\n\n${spec}\n`;
}

export type SpecFlow = Pick<FlowMeta, "id" | "title" | "description" | "checks"> & {
  subjects: string[];
};

const HEADING_RE = /^### `([^`]+)`: (.*)$/;
const NO_CHECKS = "- _No checks yet";
const FACTS_RE = /^_(?:Starts from|Subjects:|Tags:|Changes data|Slow).*_$/;

/** Reads a generated section back, so a branch's behavior can be compared with its base's. */
export function parseSpec(spec: string | undefined): SpecFlow[] {
  const sections: { heading: RegExpMatchArray; body: string[] }[] = [];
  for (const line of spec?.split("\n") ?? []) {
    const heading = line.match(HEADING_RE);
    if (heading) sections.push({ heading, body: [] });
    else if (line !== SPEC_END) sections.at(-1)?.body.push(line);
  }
  return sections.map(({ heading, body }) => {
    const paragraphs = body
      .join("\n")
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
    const last = paragraphs.at(-1) ?? "";
    const checks = last.split("\n").every((line) => line.startsWith("- ")) ? (paragraphs.pop() ?? "") : "";
    const facts = FACTS_RE.test(paragraphs.at(-1) ?? "") ? (paragraphs.pop() ?? "") : "";
    const subjects = facts.split("Subjects: ")[1]?.split(/ Tags: | Changes data\.| Slow\./)[0] ?? "";
    return {
      id: heading[1]!,
      title: heading[2]!,
      ...(paragraphs.length ? { description: paragraphs.join("\n\n") } : {}),
      checks: checks.startsWith(NO_CHECKS) ? [] : checks.split("\n").map((line) => line.slice(2)),
      subjects: [...subjects.matchAll(/`([a-z0-9-]+)`( \(expected to fail)?/g)].map(
        (match) => `${match[1]}${match[2] ? "!" : ""}`,
      ),
    };
  });
}

/** Whitespace in a description isn't behavior. */
const sameText = (a = "", b = "") => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/**
 * How intended behavior changed between two specs, flow by flow: the flows added or removed,
 * and what changed in the rest. Empty when nothing changed.
 */
export function behaviorChanges(before: readonly SpecFlow[], after: readonly SpecFlow[]): string[] {
  const old = new Map(before.map((flow) => [flow.id, flow]));
  const now = new Map(after.map((flow) => [flow.id, flow]));
  const lines: string[] = [];
  for (const flow of after) {
    const previous = old.get(flow.id);
    if (!previous) {
      lines.push(`- **New:** \`${flow.id}\`: ${flow.title}`);
      for (const check of flow.checks) lines.push(`  - + ${check}`);
      continue;
    }
    const changes: string[] = [];
    if (previous.title !== flow.title) changes.push(`  - title: "${previous.title}" → "${flow.title}"`);
    if (!sameText(previous.description, flow.description)) changes.push("  - description changed");
    for (const check of previous.checks) if (!flow.checks.includes(check)) changes.push(`  - − ${check}`);
    for (const check of flow.checks) if (!previous.checks.includes(check)) changes.push(`  - + ${check}`);
    const subjects = (spec: SpecFlow) => spec.subjects.join(", ") || "none";
    if (subjects(previous) !== subjects(flow)) {
      changes.push(`  - subjects: ${subjects(previous)} → ${subjects(flow)}`);
    }
    if (changes.length) lines.push(`- **Changed:** \`${flow.id}\`: ${flow.title}`, ...changes);
  }
  for (const flow of before) {
    if (!now.has(flow.id)) lines.push(`- **Removed:** \`${flow.id}\`: ${flow.title}`);
  }
  return lines;
}
