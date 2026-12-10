import { describe, expect, it } from "vitest";
import { checksIn, type FlowMeta } from "../meta.js";
import {
  behaviorChanges,
  extractSpec,
  parseSpec,
  renderSpec,
  SPEC_END,
  SPEC_START,
  sameSpec,
  upsertSpec,
} from "../spec.js";

const meta = (id: string, extra: Partial<FlowMeta> = {}): FlowMeta => ({
  id,
  file: `flows/${id}.flow.ts`,
  title: `Title of ${id}`,
  tags: [],
  writes: false,
  slow: false,
  body: id,
  subjects: [],
  checks: [],
  dynamicChecks: 0,
  covers: [],
  ...extra,
});

describe("checksIn", () => {
  it("reads check names in order, from any quote style and either call form", () => {
    const source = `async ({ page, check, ctx }) => {
      await check("the badge shows \\"1\\"", async () => {});
      await ctx.check('it\\'s saved', async () => {});
      await check(\`costs \\\${price}\`, async () => {}, { shot: false });
      recheck("not this one");
    }`;
    expect(checksIn(source)).toEqual({
      names: ['the badge shows "1"', "it's saved", "costs ${price}"],
      dynamic: 0,
    });
  });

  it("counts names it can't read", () => {
    const source = `async ({ check }) => {
      await check(\`total for \${subject.name}\`, async () => {});
      await check(name, async () => {});
      await check("plain", async () => {});
      await page.getByRole("checkbox").check();
      await box.check({ force: true });
    }`;
    expect(checksIn(source)).toEqual({ names: ["plain"], dynamic: 2 });
  });
});

describe("renderSpec and parseSpec", () => {
  const flows = [
    meta("home", {
      description: "The landing page.",
      checks: ["the hero shows"],
      tags: ["@smoke"],
    }),
    meta("home/cart", {
      parent: "home",
      subjects: [{ name: "free" }, { name: "legacy", expectFail: "before the fix" }],
      checks: ["the badge counts items", "the total adds up"],
      writes: true,
    }),
    meta("home/cart/empty", { parent: "home/cart" }),
  ];
  const spec = renderSpec(flows);

  it("renders a tree, then each flow with its facts and checks", () => {
    expect(spec.startsWith(SPEC_START)).toBe(true);
    expect(spec.endsWith(SPEC_END)).toBe(true);
    expect(spec).toContain(
      "home  Title of home\n└─ cart  Title of home/cart\n   └─ empty  Title of home/cart/empty",
    );
    expect(spec).toContain(
      "_Starts from `home`. Subjects: `free`, `legacy` (expected to fail: before the fix). Changes data._",
    );
    expect(spec).toContain("- _No checks yet");
  });

  it("parses back what it rendered", () => {
    expect(parseSpec(spec)).toEqual([
      {
        id: "home",
        title: "Title of home",
        description: "The landing page.",
        checks: ["the hero shows"],
        subjects: [],
      },
      {
        id: "home/cart",
        title: "Title of home/cart",
        checks: ["the badge counts items", "the total adds up"],
        subjects: ["free", "legacy!"],
      },
      { id: "home/cart/empty", title: "Title of home/cart/empty", checks: [], subjects: [] },
    ]);
  });

  it("upserts the section into a product file", () => {
    const product = "# App\n\nHand-written.\n";
    const once = upsertSpec(product, spec);
    expect(once).toBe(`# App\n\nHand-written.\n\n${spec}\n`);
    expect(upsertSpec(once, renderSpec([]))).toContain(
      "Hand-written.\n\n<!-- builtwright:behavior:start -->",
    );
    expect(extractSpec(upsertSpec(once, spec))).toBe(spec);
    expect(extractSpec("# nothing")).toBeUndefined();
  });

  it("reads descriptions with lists and paragraphs back without mistaking them for checks", () => {
    const description = "Two ways in:\n- the header link\n- the footer link\n\nBoth land on the cart.";
    const flows = [meta("a", { description, checks: ["the cart opens"] }), meta("a/b", { parent: "a" })];
    const [a, b] = parseSpec(renderSpec(flows));
    expect(a).toMatchObject({ description, checks: ["the cart opens"] });
    expect(b).toMatchObject({ checks: [], subjects: [] });
    expect(behaviorChanges(parseSpec(renderSpec(flows)), parseSpec(renderSpec(flows)))).toEqual([]);
  });

  it("keeps $ patterns in flow text literal", () => {
    const tricky = renderSpec([meta("a", { checks: ["costs $& and $1"] })]);
    expect(upsertSpec(upsertSpec("# A", tricky), tricky)).toContain("costs $& and $1");
  });
});

describe("sameSpec", () => {
  it("ignores the blank lines and trailing spaces a markdown formatter adds or removes", () => {
    const spec = renderSpec([meta("home", { checks: ["it loads"] })]);
    expect(sameSpec(spec, spec.replace(/\n\n/g, "\n").replace("it loads", "it loads  "))).toBe(true);
    expect(sameSpec(spec, spec.replace(/\n/g, "\n\n\n"))).toBe(true);
    expect(sameSpec(spec, spec.replace("it loads", "it opens"))).toBe(false);
    expect(sameSpec(undefined, spec)).toBe(false);
  });
});

describe("behaviorChanges", () => {
  it("lists new, changed and removed flows", () => {
    const before = parseSpec(
      renderSpec([
        meta("a", { checks: ["one", "two"] }),
        meta("b", { checks: ["x"] }),
        meta("c", { subjects: [{ name: "s" }] }),
      ]),
    );
    const after = parseSpec(
      renderSpec([
        meta("a", { checks: ["one", "three"], title: "Renamed" }),
        meta("c", { subjects: [{ name: "s", expectFail: "bug" }] }),
        meta("d", { checks: ["new check"] }),
      ]),
    );
    expect(behaviorChanges(before, after)).toEqual([
      "- **Changed:** `a`: Renamed",
      '  - title: "Title of a" → "Renamed"',
      "  - − two",
      "  - + three",
      "- **Changed:** `c`: Title of c",
      "  - subjects: s → s!",
      "- **New:** `d`: Title of d",
      "  - + new check",
      "- **Removed:** `b`: Title of b",
    ]);
    expect(behaviorChanges(after, after)).toEqual([]);
  });
});
