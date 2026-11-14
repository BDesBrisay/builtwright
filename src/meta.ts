import { type FlowNode, subjectsOf, writesOf } from "./flow.js";

/** What the spec and `check` know about a flow, without running it. */
export type FlowMeta = {
  id: string;
  parent?: string;
  file: string;
  title: string;
  description?: string;
  tags: string[];
  writes: boolean;
  subjects: { name: string; note?: string; expectFail?: string }[];
  checks: string[];
};

const LITERAL = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60`;
const CHECK_RE = new RegExp(String.raw`\bcheck\(\s*(${LITERAL})`, "g");

function unquote(literal: string): string {
  const body = literal.slice(1, -1);
  if (literal.startsWith('"')) {
    try {
      return JSON.parse(literal);
    } catch {
      return body;
    }
  }
  return body.replace(/\\(['"`\\$])/g, "$1");
}

/** The names of the `check(...)` calls in a flow's source, in order. */
export function checksIn(source: string): string[] {
  return [...source.matchAll(CHECK_RE)].map((match) => unquote(match[1]!));
}

export function metaOf(nodes: readonly FlowNode[]): FlowMeta[] {
  return nodes.map((node) => ({
    id: node.id,
    ...(node.parent ? { parent: node.parent.id } : {}),
    file: node.file,
    title: node.flow.title,
    ...(node.flow.description ? { description: node.flow.description } : {}),
    tags: node.flow.tags,
    writes: writesOf(node),
    subjects: subjectsOf(node)
      .filter((subject) => subject.name)
      .map(({ name, note, expectFail }) => ({
        name,
        ...(note ? { note } : {}),
        ...(expectFail ? { expectFail } : {}),
      })),
    checks: checksIn(node.flow.run.toString()),
  }));
}
