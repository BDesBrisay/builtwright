import { chromium, firefox, type PlaywrightTestArgs, type TestDetails, test, webkit } from "@playwright/test";
import { restoreCheckpoint, saveCheckpoint } from "./checkpoint.js";
import { createContext } from "./context.js";
import { startRecording } from "./coverage.js";
import { writeIfChanged } from "./discover.js";
import {
  buildTree,
  chainOf,
  type Flow,
  type FlowArgs,
  type FlowNode,
  type FlowState,
  isFlow,
  subjectsOf,
  TAG,
  tagsOf,
  testTitle,
  timeoutOf,
  writesOf,
} from "./flow.js";
import { metaOf } from "./meta.js";

export const ANNOTATION = {
  SUBJECT: "subject",
  EXPECT_FAIL: "expect-fail",
  FILE: "file",
  /** The ids of the flows the test steps through, root first, space-separated. */
  CHAIN: "chain",
  /** The checkpoint a test started from, instead of replaying the flows before it. */
  RESTORED: "restored",
} as const;
/** Set by `builtwright check`: where to write the flow metadata while Playwright lists tests. */
export const DUMP_ENV = "BUILTWRIGHT_DUMP";
export const READ_ONLY_ENV = "BUILTWRIGHT_READ_ONLY";

/** Runs a flow's checkpoint as its step, when it has one that can restore here. */
async function restore(node: FlowNode, args: FlowArgs): Promise<{ state: FlowState } | undefined> {
  const checkpoint = node.flow.checkpoint;
  if (!checkpoint) return undefined;
  if (checkpoint === true) {
    const state = await restoreCheckpoint(args.page, node.id, args.subject.name);
    if (state === undefined) return undefined;
    await test.step(`${node.flow.title} (from checkpoint)`, async () => {});
    return { state };
  }
  const state = await test.step(`${node.flow.title} (from checkpoint)`, () => checkpoint.restore(args));
  return { state: state ?? {} };
}

/** CommonJS projects hand an ES module's default export over as `module.default.default`. */
function flowOf(file: string, module: Record<string, unknown>): Flow {
  const candidates = [module.default, (module.default as any)?.default, module];
  const flow = candidates.find(isFlow);
  if (!flow) throw new Error(`${file} must \`export default defineFlow({ ... })\``);
  return flow;
}

export type FlowTest = {
  title: string;
  details: TestDetails;
  body: (args: PlaywrightTestArgs) => Promise<void>;
};

/**
 * One test per flow and subject; the generated entry file declares them. Each test walks the
 * chain from the root: every ancestor's `run` is a step that hands its return value to the next,
 * then the flow's own `run`. An expected failure must come from the flow's own step.
 *
 * The slowest tests come first, so parallel workers don't end up waiting on one that started last.
 */
export function flowTests(
  entries: readonly { id: string; file: string; module: Record<string, unknown> }[],
  slowest: readonly string[] = [],
): FlowTest[] {
  const nodes = buildTree(entries.map(({ id, file, module }) => ({ id, file, flow: flowOf(file, module) })));
  const dump = process.env[DUMP_ENV];
  if (dump) writeIfChanged(dump, `${JSON.stringify(metaOf(nodes), null, 2)}\n`);

  const tests = nodes.flatMap((node) =>
    subjectsOf(node).map((subject): FlowTest => {
      const chain = chainOf(node);
      const subjectNote = subject.note ? `${subject.name}: ${subject.note}` : subject.name;
      const annotation = [
        { type: ANNOTATION.FILE, description: node.file },
        { type: ANNOTATION.CHAIN, description: chain.map((n) => n.id).join(" ") },
        ...(subject.name ? [{ type: ANNOTATION.SUBJECT, description: subjectNote }] : []),
        ...(subject.expectFail ? [{ type: ANNOTATION.EXPECT_FAIL, description: subject.expectFail }] : []),
      ];
      return {
        title: testTitle(node, subject),
        details: { tag: tagsOf(node, subject), annotation },
        body: async ({ page }) => {
          const readOnly =
            process.env[READ_ONLY_ENV] === "1" || test.info().project.metadata?.readOnly === true;
          test.skip(writesOf(node) && readOnly, "Changes data; skipped in a read-only run");
          const timeout = timeoutOf(node);
          if (timeout) test.setTimeout(timeout);
          const context = createContext(page);
          const stopRecording = await startRecording(page, [chromium, firefox, webkit]);
          try {
            let state: FlowState = {};
            let from = 0;
            // Start from the deepest ancestor that can put the app where it left off.
            for (let i = chain.length - 2; i >= 0 && !subject.expectFail; i--) {
              const restored = await restore(chain[i]!, { ...context, page, parent: {}, subject });
              if (!restored) continue;
              test.info().annotations.push({ type: ANNOTATION.RESTORED, description: chain[i]!.id });
              state = restored.state;
              from = i + 1;
              break;
            }
            for (const current of chain.slice(from)) {
              if (current === node) test.fail(!!subject.expectFail, subject.expectFail);
              const parent = state;
              const returned = await test.step(current.flow.title, () =>
                current.flow.run({ ...context, page, parent, subject }),
              );
              state = returned ?? parent;
              if (current.flow.checkpoint === true && current !== node && !subject.expectFail) {
                await saveCheckpoint(page, current.id, subject.name, state);
              }
            }
          } finally {
            await stopRecording(test.info().title);
          }
        },
      };
    }),
  );
  const rank = ({ title, details }: FlowTest) => {
    const at = slowest.indexOf(title);
    if (at >= 0) return at;
    return slowest.length + (details.tag?.includes(TAG.SLOW) ? 0 : 1);
  };
  return tests.sort((a, b) => rank(a) - rank(b));
}
