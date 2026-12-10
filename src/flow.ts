import type { Page } from "@playwright/test";
import type { FlowContext } from "./context.js";

/**
 * A record or persona a flow runs against, such as a seeded account or a product. Extra fields
 * (`id`, `email`, …) are yours; checks read them so one flow covers many subjects.
 */
export type Subject = {
  /** kebab-case. `--subject` and the `@subject:` tag use it. */
  name: string;
  /** What the record is and why it's here. The spec and report show it. */
  note?: string;
  /**
   * Marks a known-bad record and says why. The test passes only while the flow's own steps
   * still fail on it: "before" evidence that a check really catches the bug.
   */
  expectFail?: string;
  [key: string]: any;
};

export type FlowState = Record<string, any>;

export type FlowArgs<P extends FlowState = FlowState> = FlowContext & {
  page: Page;
  /** What the parent flow's `run` returned. */
  parent: P;
  subject: Subject;
};

const FLOW = Symbol.for("builtwright.flow");

export type Flow<P extends FlowState = any> = {
  readonly [FLOW]: true;
  title: string;
  description?: string;
  tags: string[];
  subjects?: Subject[];
  writes: boolean;
  slow: boolean;
  timeout?: number;
  covers: string[];
  checkpoint?: Checkpoint;
  run: (args: FlowArgs<P>) => Promise<FlowState | void>;
};

/**
 * How children can start where this flow ends without replaying the chain up to it. `true` saves
 * the browser's state (cookies, local storage, URL) and what `run` returned the first time a test
 * gets past this flow, and restores it in later tests while the app's code is unchanged. A
 * `restore` function rebuilds the state itself, for example by creating the record through the
 * app's API, and returns what `run` would have.
 */
export type Checkpoint = true | { restore: (args: FlowArgs) => Promise<FlowState | void> };

export type FlowDefinition<P extends FlowState> = {
  /** What the user does, as a short sentence: "Add a todo". */
  title: string;
  /** The intended behavior, for people and agents reading the spec. */
  description?: string;
  /** Extra tags such as `@smoke`. They select tests with `--grep`. */
  tags?: string[];
  /** Records or personas to run against. Children inherit them, minus expected failures. */
  subjects?: Subject[];
  /** Changes data that matters. Skipped in read-only runs. */
  writes?: boolean;
  /** Takes long enough that `run --quick` should skip it and the flows under it. */
  slow?: boolean;
  /** Test timeout in ms for this flow and its descendants. */
  timeout?: number;
  /**
   * App files this flow exercises that the browser never loads, such as server code, as globs:
   * `["server/cart/**"]`. A change to them selects this flow in an affected-only run.
   */
  covers?: string[];
  /**
   * Let children start where this flow ends instead of replaying it. Only for state that
   * children can share or rebuild: see `Checkpoint`.
   */
  checkpoint?: Checkpoint;
  /** What it returns is the `parent` of its children. */
  run: (args: FlowArgs<P>) => Promise<FlowState | void>;
};

const KEBAB_RE = /^[a-z0-9][a-z0-9-]*$/;
const TAG_RE = /^@[\w:/.-]+$/;

/**
 * One step of a user journey. The type argument types `parent`, what the parent flow returned:
 * `defineFlow<{ orderId: string }>({ ... })`.
 */
export function defineFlow<P extends FlowState = FlowState>(definition: FlowDefinition<P>): Flow<P> {
  if (!definition.title?.trim()) throw new Error("A flow needs a title");
  if (typeof definition.run !== "function")
    throw new Error(`Flow "${definition.title}" needs a run function`);
  for (const tag of definition.tags ?? []) {
    if (!TAG_RE.test(tag)) throw new Error(`Tag "${tag}" must start with @ and have no spaces`);
  }
  for (const subject of definition.subjects ?? []) {
    if (!KEBAB_RE.test(subject.name)) throw new Error(`Subject name "${subject.name}" must be kebab-case`);
  }
  return {
    [FLOW]: true,
    title: definition.title.trim(),
    description: definition.description?.trim() || undefined,
    tags: definition.tags ?? [],
    subjects: definition.subjects,
    writes: definition.writes ?? false,
    slow: definition.slow ?? false,
    timeout: definition.timeout,
    covers: definition.covers ?? [],
    ...(definition.checkpoint ? { checkpoint: definition.checkpoint } : {}),
    run: definition.run,
  };
}

export const isFlow = (value: unknown): value is Flow =>
  typeof value === "object" && value !== null && (value as Flow)[FLOW] === true;

/** A flow placed in the tree. Its id is its path under the flows directory. */
export type FlowNode = {
  id: string;
  /** Relative to the project root. */
  file: string;
  flow: Flow;
  parent?: FlowNode;
  children: FlowNode[];
};

const compareIds = (a: string, b: string) => {
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1;
  }
  return left.length - right.length;
};

/**
 * Links each flow to its nearest ancestor: `cart/checkout` starts where `cart` ends. A directory
 * without its own flow just groups. Returns nodes in tree order, parents first.
 */
export function buildTree(entries: readonly { id: string; file: string; flow: Flow }[]): FlowNode[] {
  const byId = new Map<string, FlowNode>();
  for (const entry of entries) {
    if (byId.has(entry.id)) throw new Error(`Two flows have the id "${entry.id}"`);
    byId.set(entry.id, { ...entry, children: [] });
  }
  const nodes = [...byId.values()].sort((a, b) => compareIds(a.id, b.id));
  for (const node of nodes) {
    const segments = node.id.split("/");
    for (let i = segments.length - 1; i > 0 && !node.parent; i--) {
      node.parent = byId.get(segments.slice(0, i).join("/"));
    }
    node.parent?.children.push(node);
  }
  return nodes;
}

/** Root first, `node` last. */
export function chainOf(node: FlowNode): FlowNode[] {
  const chain: FlowNode[] = [];
  for (let current: FlowNode | undefined = node; current; current = current.parent) {
    chain.unshift(current);
  }
  return chain;
}

const NO_SUBJECT: Subject = Object.freeze({ name: "" });

/**
 * The subjects a flow runs against: its own, or its nearest ancestor's minus the ones expected
 * to fail there, which never get past the ancestor.
 */
export function subjectsOf(node: FlowNode): Subject[] {
  if (node.flow.subjects?.length) return node.flow.subjects;
  for (let current = node.parent; current; current = current.parent) {
    if (!current.flow.subjects?.length) continue;
    return current.flow.subjects
      .filter((subject) => !subject.expectFail)
      .map(({ expectFail: _, ...subject }) => subject as Subject);
  }
  return [NO_SUBJECT];
}

export const writesOf = (node: FlowNode) => chainOf(node).some((n) => n.flow.writes);

export const slowOf = (node: FlowNode) => chainOf(node).some((n) => n.flow.slow);

export const timeoutOf = (node: FlowNode) =>
  Math.max(0, ...chainOf(node).map((n) => n.flow.timeout ?? 0)) || undefined;

export const TAG = {
  FLOW: "@flow:",
  SUBJECT: "@subject:",
  WRITES: "@writes",
  SLOW: "@slow",
  EXPECT_FAIL: "@expect-fail",
} as const;

/** One `@flow:` tag per ancestor, so grepping a node's tag selects its whole subtree. */
export function tagsOf(node: FlowNode, subject: Subject): string[] {
  const tags = chainOf(node).map((n) => `${TAG.FLOW}${n.id}`);
  if (subject.name) tags.push(`${TAG.SUBJECT}${subject.name}`);
  if (writesOf(node)) tags.push(TAG.WRITES);
  if (slowOf(node)) tags.push(TAG.SLOW);
  if (subject.expectFail) tags.push(TAG.EXPECT_FAIL);
  tags.push(...node.flow.tags);
  return [...new Set(tags)];
}

export const testTitle = (node: FlowNode, subject: Subject) =>
  subject.name ? `${node.id} [${subject.name}]` : node.id;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A `--grep` for exactly the given flows. A title stands alone; the same id in a tag follows `@flow:`. */
export const exactGrep = (ids: readonly string[]) =>
  `(?:^|\\s)(?:${ids.map(escapeRegExp).join("|")})(?:\\s|$)`;

/** A `--grep` for the given flows and everything under them, optionally for one subject. */
export function flowGrep({ flows = [], subject }: { flows?: string[]; subject?: string }): string {
  const alternatives = flows.map((id) => escapeRegExp(`${TAG.FLOW}${id}`));
  const parts: string[] = [];
  if (alternatives.length) parts.push(`(?=.*(?:${alternatives.join("|")})(?:\\s|$))`);
  if (subject) parts.push(`(?=.*${escapeRegExp(`${TAG.SUBJECT}${subject}`)}(?:\\s|$))`);
  return parts.length ? `^${parts.join("")}` : ".";
}
