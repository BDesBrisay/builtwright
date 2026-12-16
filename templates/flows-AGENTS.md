# Writing flows

Each file here is a **flow**: one thing a user does, written as a Playwright test. Flows form a tree, and a flow starts where its parent ends:

```
{{flowsDir}}/
  home.flow.ts                 home            Open the app
  home/
    sign-up.flow.ts            home/sign-up    Create an account
    search.flow.ts             home/search     Search the catalog
    search/
      add-to-cart.flow.ts      home/search/add-to-cart
```

- A flow's **id** is its path without `.flow.ts`. Its **parent** is the flow file of the folder it sits in: `home/search.flow.ts` starts from `home.flow.ts`. A folder without its own flow only groups.
- `npx builtwright run home/search` runs `home/search` and everything under it. Each test replays its chain from the root (`home`, then `home/search`), then checks its own behavior.
- The flows are the spec. Each flow's title, description and check names are generated into the Behavior section of `PRODUCT.md`, so write them for a reader who doesn't know the code.

## A flow

```ts
import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Add an item to the cart",
  description:
    "From a product page, Add to cart puts one unit in the cart and the header badge counts it.",
  run: async ({ page, check }) => {
    await page.getByRole("button", { name: "Add to cart" }).click();
    await check("the cart badge shows 1", async () => {
      await expect(page.getByRole("link", { name: "Cart" })).toContainText("1");
    });
  },
});
```

`run` gets:

- `page`: the Playwright page, where the parent left it. A root flow starts with `page.goto("/")`, relative to the app's URL.
- `check(name, fn, { shot })`: one claim about the product. `fn` holds the assertions. The name goes into the spec, so state the behavior ("the order total includes tax"), not the mechanics ("assert div visible"). It takes a screenshot of the page, or of the `shot` locator, on pass and on fail.
- `shot(caption, locator?)` takes a screenshot for the report. `note(text)` adds a line to it.
- `parent`: whatever the parent's `run` returned, e.g. `{ orderId }`. Type it with `defineFlow<{ orderId: string }>({ ... })`.
- `subject`: the record or persona this test runs against (see Subjects below).

Every test starts in a fresh browser: no cookies, no localStorage, unless `setup` signed in. To start from saved state, seed it in the root flow before the first page load, e.g. `await page.addInitScript(() => localStorage.setItem("theme", "dark"))` before `page.goto("/")`. Per-record state belongs in a subject.

The spec is read from the source, so write each `check("...")` name as a plain string, directly in `run`, and assert the value the name states: `check("the count is still 3 after a reload", ...)` expects `"Count is 3"`, not `parent.count`. A name built with `${...}`, or a check inside a helper function, doesn't reach `PRODUCT.md`. Helpers are fine for the steps, and can live in this folder: only `*.flow.ts` files are flows.

## Writing good flows

- **One behavior per flow.** Shared setup goes in the parent, not copied between siblings. If two flows start the same way, give them a common parent.
- **Check what the user would notice**: the text, the count, the new row, the URL, the downloaded file. A flow without a check proves only that the clicks didn't throw.
- **Make a check prove its own name.** "The total includes tax" has to assert the total. If it would still pass with the feature removed, it proves nothing: `npx builtwright prove` runs your changed flows without your change, and they should fail. For a claim about how something looks that no text or role shows (a canvas, a chart, a color), `expect(locator).toHaveScreenshot()` compares pictures: create the baseline with `npx builtwright run <flow> -- --update-snapshots` and commit it from `{{flowsDir}}/__screenshots__/`.
- **Locate like a user**: `getByRole`, `getByLabel`, `getByText`, `getByPlaceholder`. Use `getByTestId` only when nothing user-visible is stable. Never CSS classes or nth-child.
- **Never sleep.** `expect` retries until its timeout. Give slow things a longer `timeout`, or set the flow's `timeout` (ms). Mark a flow that takes over 20 seconds `slow: true`; `run --quick` skips it. A `check` waits (up to 2s) for the page's animations to end before it runs, so measuring where something lands, with `boundingBox()`, reads where it comes to rest.
- **Let deep trees skip the replay.** When the children of a flow can share the state it leaves (cookies, local storage, the page), mark it `checkpoint: true`. When the state lives on the server and each child needs its own, give it `checkpoint: { restore }`, which builds that state the quick way, for example through the app's API.
- **Say what a flow covers outside the browser.** `builtwright run` picks the tests a change affects from what each test ran in the browser, and in a Node server when each worker starts its own copy (`{port}` in `app.url`). When it can't see server code (a shared app, or a server not in Node), list the server files a flow exercises in `covers: ["server/orders/**"]`.
- **Make it repeatable.** Use data the flow creates itself, or seeded records named in `PRODUCT.md`. Don't depend on another test having run first.
- **Stay inside the app.** For a link to another site, check its `href` rather than loading the site. Stub third-party APIs with `page.route("https://api.example.com/**", (route) => route.fulfill({ json: { ok: true } }))`.
- **Read what's already here first.** Extend the existing tree instead of starting a parallel one.
- **Keep them type-clean.** Playwright runs flows without type-checking them, so `npx builtwright check` does, and warns about errors.

## Subjects

When a flow should run against several records or personas, list them. Children inherit them.

```ts
subjects: [
  { name: "free-plan", email: "free@example.com", note: "Seeded free account" },
  { name: "pro-plan", email: "pro@example.com", note: "Seeded pro account" },
],
run: async ({ page, subject, check }) => { /* use subject.email */ },
```

There is one test per subject: `home/sign-in [free-plan]`. `--subject free-plan` runs only that one.

## Bug fixes: before and after

A fix gets a check that fails without it. When you have a record that still shows the bug, keep it as "before" evidence:

```ts
subjects: [
  { name: "fixed-order", id: "123" },
  { name: "legacy-order", id: "456", expectFail: "created before the rounding fix" },
],
```

The `expectFail` test passes only while this flow's own steps still fail on that record, so the report shows the check catching the bug next to it passing on the fix.

## Signing in

When most flows need a signed-in user, sign in once instead of in every chain. Set `setup: "{{flowsDir}}/setup.ts"` in `builtwright.config.ts`, and in that file:

```ts
import { defineSetup } from "builtwright";

export default defineSetup(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "demo@example.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
});
```

Every flow then starts signed in. Flows that change shared data get `writes: true`; `npx builtwright run --read-only` skips them.

## When a flow fails

1. Read the output of `npx builtwright run`. For each failure it names the check that failed, what was expected and what the page showed, the failure screenshot, and the command that opens the trace. A test that says "failed in `home/search`" broke in that ancestor: fix that one first. The full evidence is in `.builtwright/report/report.md`.
2. Decide which side is wrong:
   - **The app regressed**: the behavior the check describes is broken. Fix the app, not the flow.
   - **The behavior changed on purpose**: update the flow's checks, title and description to describe the new behavior. The spec diff in `PRODUCT.md` then shows reviewers what changed.
   - **The flow drifted**: a label or locator moved, but the behavior didn't. Update the locator and keep what the check proves.
   - **The environment**: the app didn't start, or data is missing. Fix the setup, and record the fix in `PRODUCT.md` under "Run it locally".
3. Never weaken a check to make it pass: no deleted assertions, looser matchers or skipped tests.

## Starting a suite for an existing app

1. Read the app's routes and main screens, and fill in the TODO sections of `PRODUCT.md`.
2. List the journeys that matter most: the core task first, then whatever else users rely on, such as signing in, creating and editing records, settings and billing. A small app might have only a home page and a few things to do on it; that's a root flow and a few children.
3. Make the tree: one root per entry point, one child per step that builds on it. Start with the five to ten flows that would hurt most if they broke, then grow it with every change.
4. `npx builtwright run`, then `npx builtwright check`.
