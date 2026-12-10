import { type FlowNode, slowOf, subjectsOf, writesOf } from "./flow.js";

/** What the spec and `check` know about a flow, without running it. */
export type FlowMeta = {
  id: string;
  parent?: string;
  file: string;
  title: string;
  description?: string;
  tags: string[];
  writes: boolean;
  slow: boolean;
  subjects: { name: string; note?: string; expectFail?: string }[];
  checks: string[];
  /** `check(...)` calls whose name isn't plain text, such as `${name} works`, so the spec can't show them. */
  dynamicChecks: number;
  /** What the flow does, without what it calls its checks: two equal bodies prove the same thing. */
  body: string;
  /** App files it exercises that the browser doesn't load, as globs. */
  covers: string[];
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

const TEMPLATE_WITH_VALUE = String.raw`\x60(?:[^\x60\\$]|\\.|\$(?!\{))*\$\{`;
/** A name built in code: a template with a `${}` value, or a variable. `locator.check()` has neither. */
const DYNAMIC_CHECK_RE = new RegExp(
  String.raw`\bcheck\(\s*(?:${TEMPLATE_WITH_VALUE}|[A-Za-z_$][\w$.]*\s*,)`,
  "g",
);

/** The names of the `check(...)` calls in a flow's source, in order, and how many have no plain-text name. */
export function checksIn(source: string): { names: string[]; dynamic: number } {
  const names = [...source.matchAll(CHECK_RE)]
    .map((match) => match[1]!)
    .filter((literal) => !(literal.startsWith("`") && /(^|[^\\])\$\{/.test(literal)))
    .map(unquote);
  return { names, dynamic: source.match(DYNAMIC_CHECK_RE)?.length ?? 0 };
}

/** Check names, timeouts and whitespace don't change what a flow proves. */
const bodyOf = (source: string) =>
  source
    .replace(CHECK_RE, "check(")
    .replace(/\btimeout:\s*[\d_]+/g, "timeout")
    .replace(/\s+/g, "");

export function metaOf(nodes: readonly FlowNode[]): FlowMeta[] {
  return nodes.map((node) => {
    const source = node.flow.run.toString();
    const checks = checksIn(source);
    return {
      id: node.id,
      ...(node.parent ? { parent: node.parent.id } : {}),
      file: node.file,
      title: node.flow.title,
      ...(node.flow.description ? { description: node.flow.description } : {}),
      tags: node.flow.tags,
      writes: writesOf(node),
      slow: slowOf(node),
      subjects: subjectsOf(node)
        .filter((subject) => subject.name)
        .map(({ name, note, expectFail }) => ({
          name,
          ...(note ? { note } : {}),
          ...(expectFail ? { expectFail } : {}),
        })),
      checks: checks.names,
      dynamicChecks: checks.dynamic,
      body: bodyOf(source),
      covers: node.flow.covers,
    };
  });
}
