<p align="center"><img src="docs/mark.svg" width="72" height="72" alt=""></p>

<h1 align="center">BuiltWright</h1>

<p align="center"><strong>Browser tests for AI-written code.</strong></p>

<p align="center"><a href="https://bdesbrisay.github.io/builtwright/">Website</a> · <a href="https://www.npmjs.com/package/builtwright">npm</a> · <a href="CONTRIBUTING.md">Contributing</a></p>

BuiltWright keeps your product's spec, work log and browser tests in the repo. Any coding agent (Claude Code, Codex, Cursor, Copilot) can pick up where the last one stopped, and every change is proven in a real browser before it merges. It works with any web app: React, Next.js, Vue, Svelte, Angular or plain HTML.

| It adds                  | What it's for                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| `PRODUCT.md`             | What the product is, how it's built and run, and a Behavior section generated from the tests           |
| `ROADMAP.md`, `worklog/` | What's happening now and next, and what each change did, so you can switch agents mid-project          |
| `flows/`                 | Playwright tests shaped as a tree of user journeys. Each flow starts where its parent ends             |
| `AGENTS.md`, agent hooks | The rules for agents, and `builtwright check`, which fails when app code changes without a test or log |

## Quick start

**1. Install it** in your web app (Node 20.19 or later):

```bash
npm install -D builtwright @playwright/test
npx builtwright init
```

`init` detects your framework, package manager and dev server, writes the files above (plus `builtwright.config.ts` and a starter flow), sets up local agent hooks and downloads Chromium.

Before merging a PR, run `npx builtwright run --all` locally on the latest PR commit, then `npx builtwright check`. Both must pass. Commit `AGENTS.md` so the same instructions come with every checkout.

To opt into GitHub Actions, run `npx builtwright init --ci`. This adds a workflow that runs every flow and uploads evidence on pull requests and pushes to the default branch. Hosted runs and artifacts can consume your GitHub allowance. Plain `init` and `init --no-ci` preserve existing workflows. To switch an existing project to local runs, disable its BuiltWright workflow on GitHub or remove `.github/workflows/builtwright.yml` from the repository.

**2. Ask your coding agent:**

> Set up builtwright: fill in PRODUCT.md and write flows for this app's main journeys.

**3. Keep building.** That's the whole setup. `AGENTS.md` tells every agent how to work, so each task comes with a test and a log entry without you asking. When you switch agents, the next one runs `npx builtwright status` and carries on.

## For agents

`init` puts these instructions in `AGENTS.md`. For Claude Code, `CLAUDE.md` imports them: `init` sets that up when the project already has a `CLAUDE.md` or `.claude/`, and `npx builtwright init --hooks cursor,claude` adds it to any project. In short, for every task that changes the app:

1. `npx builtwright status`: read where the project stands, the roadmap, recent work and what the product is.
2. Change the app, and add or update the flow in `flows/` that proves the change.
3. `npx builtwright run`: run the affected flows in a real browser. Fix the app or flow until they pass, and never weaken a check to get a pass.
4. `npx builtwright log "<what you did>"`: write down what changed and why, what didn't work, and what's left.
5. `npx builtwright check`: update the spec and confirm nothing was skipped. Put `npx builtwright report --summary` in your reply.

To have every agent use BuiltWright in all your projects, add this to your global agent instructions (for example `~/.codex/AGENTS.md`, imported from `~/.claude/CLAUDE.md`):

```md
## BuiltWright

In web app projects, use BuiltWright: `npm i -D builtwright @playwright/test`, then `npx builtwright init`.
In a project that has it, start with `npx builtwright status`, prove each change with a flow,
run `npx builtwright run`, record it with `npx builtwright log "<what you did>"`, and finish with `npx builtwright check`.
Before merging a PR, run `npx builtwright run --all` locally on its latest commit, then `npx builtwright check`.
Merge only when both pass. Enable hosted CI only on explicit request.
```

## The loop

```mermaid
flowchart LR
  task[Agent gets a task] --> read[Reads PRODUCT.md]
  read --> code[Changes the app]
  code --> flow[Adds or updates a flow]
  flow --> run[builtwright run]
  run -->|fails| code
  run -->|passes| check[builtwright check]
  check -->|app changed, no flow| flow
  check -->|passes| done[Done: evidence in the PR]
```

1. The agent reads `PRODUCT.md` to learn the product and how to run it.
2. It changes the app and adds or updates the flow that proves the change.
3. `npx builtwright run` starts the app (or reuses a running one) and runs the flows. It prints a line per test, and for each failure the check that failed, what the page showed, a screenshot and the trace. It also writes evidence: a markdown report with a screenshot of every check.
4. `npx builtwright check` regenerates the Behavior section of `PRODUCT.md` and fails if app code changed without a flow.
5. When the agent tries to stop early, the stop hook sends it back with what's missing: a flow, or a passing run of its latest changes.
6. Before merging, the agent runs the full suite locally with `npx builtwright run --all` and finishes with `npx builtwright check`.

A failing run tells the agent exactly what broke:

```
builtwright: 5 tests against http://localhost:5173

  ✓ home  0.4s
  ✓ home/documentation  0.8s
  ✗ home/count  failed  10.6s
      at check "one click shows Count is 1"
      Error: expect(locator).toHaveText(expected) failed

      Locator:  getByRole('button', { name: /^Count is \d+$/ })
      Expected: "Count is 1"
      Received: "Count is 2"
      screenshot: .builtwright/report/shots/013-failed-one-click-shows-count-is-1.png
      trace: npx playwright show-trace .builtwright/test-results/flows-home-count-flows/trace.zip
  ✗ home/count/reload  failed in `home/count`, before its own steps ran  10.5s

3 passed · 2 failed against http://localhost:5173 in 11.8s
Evidence: .builtwright/report/report.md
```

## Writing a flow

```ts
// flows/home/search/add-to-cart.flow.ts
import { defineFlow, expect } from "builtwright";

export default defineFlow({
  title: "Add an item to the cart",
  description: "From search results, Add to cart puts one unit in the cart and the header badge counts it.",
  run: async ({ page, check }) => {
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await check("the cart badge shows 1", async () => {
      await expect(page.getByRole("link", { name: "Cart" })).toContainText("1");
    });
  },
});
```

- **The file's path is its id**, and its parent is the flow of the folder it sits in. Adding a flow is adding a file; there's no registry.
- **Each test replays its chain** from the root, then runs its own steps. `npx builtwright run home/search` runs that flow and everything under it.
- **`check(name, fn)`** is one claim about the product. The name goes into the spec, so write it as a plain string; the report shows a screenshot of each check passing or failing. It first waits for the page's animations to end, so it measures where things come to rest.
- `run` also gets `shot(caption, locator?)`, `note(text)`, `parent` (what the parent's `run` returned; type it with `defineFlow<{ orderId: string }>`) and `subject` (below).

### Subjects and expected failures

Run one flow against several records or personas, and keep a known-bad record as "before" evidence for a fix:

```ts
subjects: [
  { name: "fixed-order", id: "123" },
  { name: "legacy-order", id: "456", expectFail: "created before the rounding fix" },
],
```

There's one test per subject. The `expectFail` test passes only while the flow's own steps still fail on that record, so the report shows the check catching the bug next to it passing on the fix. Children inherit their parent's subjects, minus the expected failures.

### Signing in once

```ts
// builtwright.config.ts
export default defineConfig({
  app: { command: "npm run dev", url: "http://localhost:3000" },
  setup: "flows/setup.ts",
});

// flows/setup.ts
import { defineSetup } from "builtwright";

export default defineSetup(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL ?? "demo@example.com");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
});
```

Every flow then starts signed in.

## PRODUCT.md

`init` writes it with TODO sections: what the product is, users and roles, architecture, how to run it, and conventions. Your agent fills them in, and keeps them true as the code changes. `check` warns while TODOs remain.

The end of the file is generated from the flows on every `check`:

```md
### `home/search/add-to-cart`: Add an item to the cart

From search results, Add to cart puts one unit in the cart and the header badge counts it.

_Starts from `home/search`._

- the cart badge shows 1
```

On a branch, `check` compares this section with the base branch's and lists the behavior changes: new flows, removed flows, and added or removed checks. The PR comment shows them above the results.

## Switching agents

`npx builtwright status` prints what an agent needs to carry on: the branch and anything unverified, the roadmap, the last five work-log entries and the product description. `AGENTS.md` tells every agent to start there, and in Claude Code a hook runs it for them.

- **`PRODUCT.md`** says what the product is and where it's headed.
- **`ROADMAP.md`** says what's happening now, next and later.
- **`worklog/`** has a file per entry, so branches don't conflict. `npx builtwright log "Add search"` starts one: what changed and why, what didn't work, what's left.

Once `worklog/` exists, `check` fails when app code changes without an entry. A `No-Flow` change needs none.

## Fast runs

- **Only what a change affects.** `npx builtwright run` with no flows named runs the tests that can see your change, not the whole suite. Every run records which lines of which files each test runs in the browser (Chromium's coverage; in other browsers, which files it loads). The next run diffs the code against what was recorded and picks:
  - tests that run a changed line, or load a changed file,
  - tests whose flow file, or a helper it imports, changed,
  - tests that failed, were skipped by `--quick`, or haven't run yet,
  - and each picked test's parent, so the step it starts from is checked too.

  It prints how many it picked and why, and `Nothing to run` when no test runs the changed code.

  Server code counts too when each worker starts its own copy of the app (`{port}` in `app.url`) and the server runs in Node. `run` turns on Node's coverage in the copy's processes, so each test records the server lines its own requests ran; what ran while the app started, or while `setup` signed in, counts for every test. TypeScript run through a loader such as tsx counts line by line too, through the source map of the code Node ran; code Node runs changed with no source map counts as the whole file. So do the dev servers of Next.js, SvelteKit and React Router (Remix): `run` reads the source maps of the server chunks Next builds into `.next/` and of the modules Vite compiles, and finds your files in them. So do their production servers when the build writes server source maps: `next build` and SvelteKit's `node build` do by default, React Router's `react-router-serve` with `build: { sourcemap: true }`, and `next build --webpack` with `experimental.serverSourceMaps`. A server you build yourself counts when the build writes a source map next to the bundle (`--sourcemap`). Of what the request that checks the app is up runs (`app.url`), only the set-up a request does once (imports, declarations, a dev server compiling the page) counts for every test; the rest counts for the tests whose own requests run it.

  When it can't tell, it runs everything and says why: the config or `package.json` changed, or an app file no test ran changed, such as server code of a shared app or one not in Node. List those files in the `covers` of the flows that exercise them, and the next change to them runs just those flows and what's under them:

  ```ts
  export default defineFlow({ title: "Check out", covers: ["server/orders/**"], run: async () => {} });
  ```

  An app that serves a built bundle (`vite build`, webpack, rolldown) works the same when the build writes source maps: `run` reads them to see which source lines each test ran. Turn them on with Vite's `build: { sourcemap: true }`, or `"hidden"` to leave the comment out of the bundle; `run` then looks for `<bundle>.map` next to it. Without them, a change to a bundled file runs everything, and `run` says so.

  CI runs every test, and so does `run --all`. An agent's keep-or-discard gate can use plain `run`: it's green only when every affected test passes.

- **Checkpoints.** Every test replays its chain of parent flows, which is what makes it independent, and also what makes deep trees slow. A flow marked `checkpoint: true` saves where it left the browser (cookies, local storage, the page's path and what `run` returned) the first time a test gets past it, and the tests under it start there instead, until the app's code changes. The flow's own test still replays everything, so the shortcut is checked on every run. Use it only when the children can share that state; when the state lives on the server, give a `restore` function that rebuilds it fast, for example through the app's API, and returns what `run` would:

  ```ts
  checkpoint: { restore: async ({ page }) => ({ orderId: await createOrderThroughApi(page) }) },
  ```

- **`npx builtwright run --quick`** skips flows marked `slow: true`, and those under them. Use it while you work, and run everything before you merge. `run` suggests the flag for any flow that takes over 20 seconds.
- **A server per worker.** Flows that run in parallel against one server can trip over each other's data. Put `{port}` in the URL and each worker starts its own copy of the app, signed in by your `setup`:

  ```ts
  app: {
    command: "npm run dev", // `PORT` is set; or use {port}, e.g. "vite --port {port}"
    url: "http://localhost:{port}",
    env: { DATA_DIR: ".data/{worker}" }, // {worker} is 0, 1, 2…
  },
  ```

- **Slowest first.** Each run starts with the flows that took longest last time, so no worker is left waiting on a long one that started late.

## Checks that prove something

- **`npx builtwright prove`** runs the flows you changed against the app from before your change. They should fail there; one that passes doesn't prove the change. `app.command` has to work in a fresh checkout, with your `node_modules` linked in (copied for Next.js, which needs its own); if the app needs building first, set `prove: { build: "npm run build" }`.
- **Pictures, for what no text shows.** A canvas, a chart or a color has no text to assert, so check it with `expect(locator).toHaveScreenshot()`. Baselines are saved in `flows/__screenshots__/`, one per platform: commit them, so CI compares against them and `prove` can show the old app looks different. Update them with `npx builtwright run <flow> -- --update-snapshots`.
- **`check`** warns about sibling flows that do the same thing under different names.
- **`run`** warns about a check that passes without asserting anything.

## Commands

| Command                         |                                                                                                                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx builtwright init`          | Set up a project. `--no-install`, `--ci`, `--no-ci`, `--hooks cursor,claude\|none`, `--force`                                                                                                                                                              |
| `npx builtwright run [flow...]` | Run flows and their subtrees; with none named, the tests the changes since the last run affect (in CI or with `--base-url`, all). `--all`, `--quick`, `--subject`, `--grep`, `--headed`, `--ui`, `--read-only`, `--base-url <url>`, `-- <playwright args>` |
| `npx builtwright check`         | Flows load and type-check, the spec is current, app changes come with flow and work-log changes. `--base <ref>`, `--ci`                                                                                                                                    |
| `npx builtwright prove`         | Run the changed flows against the app from before the change, where they should fail. `--base <ref>`                                                                                                                                                       |
| `npx builtwright status`        | Print where the project stands, for the next agent                                                                                                                                                                                                         |
| `npx builtwright log "<title>"` | Add a work-log entry. `--note "<text>"` fills it in; so do the sentences after the first one in the title                                                                                                                                                  |
| `npx builtwright report`        | Print the last run's evidence as markdown, with a warning when the code changed after that run. `--summary` prints just the verdict and table; `--image-base <url>` prefixes screenshot links                                                              |
| `npx builtwright stats`         | Summarize this machine's BuiltWright usage across all projects. `--since 7d`, `--project <name>`, `--json`; `stats off`, `stats on`, `stats path`                                                                                                          |

`flows/cart/checkout.flow.ts` and `cart/checkout` both work as a flow argument. Under the hood it's Playwright: `npx playwright test -c builtwright.config.ts` works too, and so do traces, `--ui` and `show-trace`.

## Usage stats

BuiltWright keeps a log of how it's doing on your machine, so you can see where it's slow, flaky or picking the wrong tests. Every command appends a line to `~/.builtwright/metrics/events.jsonl`: the command, how long it took, the project, the BuiltWright version, and for `run` which tests it picked and why, how each one did, retries and checkpoints. The log is shared by every project on the machine. **Nothing is ever sent anywhere**; there's no network code involved.

`npx builtwright stats` sums it up: commands and their timings, affected-only selection, pass, fail and flaky rates, each project, the slowest, flakiest and most failing tests, and errors. `--since 7d` and `--project <name>` narrow it, and `--json` prints the numbers.

To stop recording, run `npx builtwright stats off`, or set `BUILTWRIGHT_METRICS=0` or `DO_NOT_TRACK=1`. It's off in CI unless `BUILTWRIGHT_METRICS=1`. `BUILTWRIGHT_HOME` moves the folder. Each line is a span (`trace_id`, `span_id`, `parent_id`, `name`, `kind`, `start`, `end`, `duration_s`, `attrs`), one for the command and one for each test it ran, so any JSONL tool can read it.

## Config

```ts
import { defineConfig } from "builtwright";

export default defineConfig({
  app: {
    command: "npm run dev", // omit when something else starts the app
    url: "http://localhost:3000",
    timeout: 120, // seconds to wait for it
    env: { NODE_ENV: "test" },
  },
  flowsDir: "flows",
  setup: "flows/setup.ts",
  product: "PRODUCT.md",
  coverage: {
    include: ["src/**", "app/**"], // app code: a change here needs a flow change; "../api/**" reaches a sibling package
    exclude: ["src/generated/**"], // added to the defaults (docs, tests, lockfiles, dotfiles)
  },
  readOnly: false, // true skips flows marked `writes: true`
  prove: { build: "npm run build" }, // run in the old checkout before `prove` runs its flows
  use: { locale: "en-US" }, // Playwright `use` options
  playwright: { workers: 2 }, // any other Playwright config
});
```

| Environment            |                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `BUILTWRIGHT_BASE_URL` | Test an app that's already deployed (same as `run --base-url`); the app isn't started, and every flow runs |
| `BUILTWRIGHT_BASE`     | The branch `check` compares with (default: the PR's base, then `origin/HEAD`, `main` or `master`)          |
| `BUILTWRIGHT_NO_FLOW`  | A reason this change needs no flow, e.g. set from a PR label in CI                                         |

## When a change needs no flow

A refactor or a dependency bump changes no behavior. Add a `No-Flow: <reason>` line to a commit message on the branch, and `check` accepts it and prints the reason. Exclude generated or non-app files with `coverage.exclude`.

## Agents

- **Any agent that reads `AGENTS.md`** (Cursor, Codex, Copilot, Windsurf, Amp, Jules and more) gets the rules from the block `init` adds.
- **Cursor**: a `stop` hook runs `check`, and sends the agent a follow-up when the change has no flow or hasn't passed a run since its last edit. It gives up after three nudges.
- **Claude Code** (with `CLAUDE.md` or `.claude/` in the project, or `init --hooks cursor,claude`): `CLAUDE.md` imports `AGENTS.md`, a `SessionStart` hook prints `status`, and a `Stop` hook does the same as Cursor's, once per stop.
- A hook that crashes never blocks the agent.

## FAQ

**Why not plain Playwright?** It is Playwright, with the parts an agent needs: a structure it can extend without making a mess (the tree), a spec it can read before it starts, and a guard it can't skip. Flow files are ordinary Playwright code.

**Does every test re-run its ancestors?** Yes. That's what makes each test independent and lets you run any subtree on its own. Keep roots cheap, and sign in once with `setup`.

**My app needs a database and seed data.** Point `app.command` at a script that starts everything (`docker compose up -d && npm run seed && npm run dev`), and write it down in `PRODUCT.md` under "Run it locally".

**Can I run it against staging?** `npx builtwright run --base-url https://staging.example.com --read-only`. `--base-url` uses the deployed app instead of starting `app.command`, and runs every flow, since local changes don't say what changed there. `--read-only` skips flows marked `writes: true` and the flows under them; check that the rest are safe to run against shared data.

## Requirements

Node 20.19 or later, and `@playwright/test` 1.52 or later.

## License

MIT
