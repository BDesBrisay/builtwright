import { describe, expect, it } from "vitest";
import {
  buildTree,
  chainOf,
  defineFlow,
  flowGrep,
  subjectsOf,
  tagsOf,
  testTitle,
  timeoutOf,
  writesOf,
} from "../flow.js";
import { flowTests } from "../register.js";

const run = async () => {};
const flow = (extra: Partial<Parameters<typeof defineFlow>[0]> = {}) =>
  defineFlow({ title: "A flow", run, ...extra });

const tree = (flows: Record<string, ReturnType<typeof flow>>) =>
  buildTree(Object.entries(flows).map(([id, f]) => ({ id, file: `flows/${id}.flow.ts`, flow: f })));

describe("defineFlow", () => {
  it("rejects a missing title, bad tags and bad subject names", () => {
    expect(() => defineFlow({ title: " ", run })).toThrow("needs a title");
    expect(() => flow({ tags: ["smoke"] })).toThrow("must start with @");
    expect(() => flow({ subjects: [{ name: "Bad Name" }] })).toThrow("kebab-case");
  });
});

describe("flowTests", () => {
  const entry = (id: string, extra = {}) => ({ id, file: `${id}.flow.ts`, module: { default: flow(extra) } });

  it("starts the slowest tests first, then flows marked slow, then the rest in tree order", () => {
    const entries = [entry("a"), entry("b"), entry("c", { slow: true }), entry("d"), entry("e")];
    expect(flowTests(entries, ["e", "b"]).map((test) => test.title)).toEqual(["e", "b", "c", "a", "d"]);
  });

  it("tags everything under a slow flow as slow", () => {
    const tests = flowTests([entry("a", { slow: true }), entry("a/b"), entry("c")]);
    const slow = tests.filter((test) => test.details.tag?.includes("@slow")).map((test) => test.title);
    expect(slow).toEqual(["a", "a/b"]);
  });
});

describe("buildTree", () => {
  it("links each flow to its nearest ancestor and orders parents first", () => {
    const nodes = tree({
      "home/search/cart": flow(),
      "admin/users": flow(),
      home: flow(),
      "home/search": flow(),
    });
    expect(nodes.map((n) => n.id)).toEqual(["admin/users", "home", "home/search", "home/search/cart"]);
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    expect(byId["admin/users"]!.parent).toBeUndefined();
    expect(byId["home/search/cart"]!.parent?.id).toBe("home/search");
    expect(chainOf(byId["home/search/cart"]!).map((n) => n.id)).toEqual([
      "home",
      "home/search",
      "home/search/cart",
    ]);
  });

  it("skips a folder without its own flow", () => {
    const nodes = tree({ home: flow(), "home/settings/billing": flow() });
    expect(nodes[1]!.parent?.id).toBe("home");
  });

  it("rejects duplicate ids", () => {
    expect(() =>
      buildTree([
        { id: "a", file: "a.flow.ts", flow: flow() },
        { id: "a", file: "a.flow.js", flow: flow() },
      ]),
    ).toThrow('Two flows have the id "a"');
  });
});

describe("subjects", () => {
  const nodes = tree({
    list: flow({ subjects: [{ name: "work" }, { name: "legacy", expectFail: "old" }] }),
    "list/add": flow(),
    "list/add/done": flow({ subjects: [{ name: "inbox" }] }),
    solo: flow(),
  });
  const [list, add, done, solo] = nodes;

  it("inherits the nearest ancestor's subjects, minus expected failures", () => {
    expect(subjectsOf(list!).map((s) => s.name)).toEqual(["work", "legacy"]);
    expect(subjectsOf(add!)).toEqual([{ name: "work" }]);
    expect(subjectsOf(done!).map((s) => s.name)).toEqual(["inbox"]);
    expect(subjectsOf(solo!)).toEqual([{ name: "" }]);
  });

  it("titles and tags tests so a node's tag selects its subtree", () => {
    const legacy = subjectsOf(list!)[1]!;
    expect(testTitle(list!, legacy)).toBe("list [legacy]");
    expect(testTitle(solo!, subjectsOf(solo!)[0]!)).toBe("solo");
    expect(tagsOf(add!, { name: "work" })).toEqual(["@flow:list", "@flow:list/add", "@subject:work"]);
    expect(tagsOf(list!, legacy)).toContain("@expect-fail");
  });
});

describe("chain properties", () => {
  it("writes and timeouts spread down the chain", () => {
    const [root, child] = tree({
      a: flow({ writes: true, timeout: 90_000 }),
      "a/b": flow({ timeout: 5_000 }),
    });
    expect(writesOf(child!)).toBe(true);
    expect(timeoutOf(child!)).toBe(90_000);
    expect(timeoutOf(root!)).toBe(90_000);
  });
});

describe("flowGrep", () => {
  const titles = [
    "home @flow:home",
    "home/search [a] @flow:home @flow:home/search @subject:a",
    "home/search-bar @flow:home @flow:home/search-bar",
    "home/search [b] @flow:home @flow:home/search @subject:b",
  ];
  const matching = (grep: string) => titles.filter((t) => new RegExp(grep).test(t));

  it("selects a subtree without its similarly named siblings", () => {
    expect(matching(flowGrep({ flows: ["home/search"] }))).toEqual([titles[1], titles[3]]);
  });

  it("combines flows and a subject", () => {
    expect(matching(flowGrep({ flows: ["home/search", "home/search-bar"], subject: "b" }))).toEqual([
      titles[3],
    ]);
    expect(matching(flowGrep({}))).toEqual(titles);
  });
});
