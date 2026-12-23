# BuiltWright

The source of truth for what this product is, how it's built and how to run it. Read it before changing the code. When a change makes any part of it wrong, fix that part in the same change. The Behavior section at the end is generated from the flows in `flows/`, so it's always what the end-to-end tests prove.

## What it is

A command-line tool and test library for web apps that coding agents work on. It keeps three things in the app's repo: end-to-end browser tests shaped as user journeys (flows), a product description whose behavior section is generated from them, and a roadmap with a work log. Any agent can read those, pick the project up and prove its changes.

## Direction

- **Switching agents costs nothing.** Everything the next agent needs is in the repo, in plain markdown. Nothing depends on one vendor's memory.
- **A pass means something.** Checks that can't fail get called out.
- **Verification is quick enough to do every time.**
- **Small and plain.** Prefer a file anyone can read to a feature, and a good default to a setting. It's Playwright underneath and doesn't hide that.

## Users and roles

Developers who build web apps with coding agents, and the agents themselves. The agents run most of the commands; people read `PRODUCT.md`, the work log and the evidence on pull requests.

## Architecture

- `src/config.ts` turns `builtwright.config.ts` into a Playwright config (screenshot baselines go in `flows/__screenshots__/`), and writes the one test file Playwright runs (`.builtwright/flows.spec.ts`, from `src/discover.ts`).
- `src/register.ts` makes one test per flow and subject from the tree in `src/flow.ts`. Each test replays its ancestors first, or starts from the deepest ancestor with a usable checkpoint (`src/checkpoint.ts`).
- `src/coverage.ts` records, in each test, which lines of which files the browser ran, and the server lines a worker's own Node copy of the app ran (`src/server-hook.ts`, loaded into it through `NODE_OPTIONS`). `src/cli/affected.ts` keeps that record in `.builtwright/affected/` and picks the tests a change affects for a plain `run`.
- `src/app.ts` and `src/fixtures.ts` start a copy of the app for each worker when `app.url` has `{port}` in it.
- `src/report/` is the Playwright reporter: the terminal output, `report.md`, screenshots and the timings that order the next run.
- `src/spec.ts` and `src/meta.ts` generate and compare the Behavior section.
- `src/metrics.ts` records each command, and each test a run ran, as spans in `~/.builtwright/metrics/events.jsonl`, shared by every project on the machine and never sent anywhere. `src/cli/stats.ts` is `stats`, which sums them up.
- `src/cli/` has a file per command. `check.ts` is the guard that hooks and CI run; `handoff.ts` is `status` and `log`; `prove.ts` runs flows against the code from before a change.
- `templates/` is what `init` writes into a project. Generated instructions require a full local run and check before merging. Only `init --ci` adds a GitHub Actions workflow. `docs/` is the website, served from `main`.

## Run it locally

Node 22, Python 3 and Chromium (`npx playwright install chromium`). `npm ci`, then:

- `npm run verify` runs lint, types, unit tests and the self-test.
- `npm run build && npx builtwright run` runs the flows. They use the built CLI in `dist/`, so build first.

`npx builtwright prove` builds the old version with `npm run build` first (`prove.build` in the config), so it tests BuiltWright's own changes too.

## Conventions

- A change to `src/` or `templates/` comes with a flow change and a work-log entry.
- Flows test the CLI by running it in a throwaway project (`flows/project.ts`), with its own `BUILTWRIGHT_HOME` so tests never write to the developer's usage log. `selftest/run.mjs` drives the longer loop through hooks and CI.
- Existing projects keep working: new behavior is opt-in, by a config value or by a file existing.
- Comments say why. Messages tell an agent what to do next.

<!-- builtwright:behavior:start -->

## Behavior

_Generated from the flows by `builtwright check`. Edit the flows, not this section._

```
cli  Use BuiltWright in a project
├─ affected  Run only the affected tests
├─ affected-built  Run only the affected tests of a built app
├─ affected-bundled  Run only the affected tests of a bundled server
├─ affected-ts  Run only the affected tests of a TypeScript server
├─ base-url  Check a deployed copy of the app
├─ check-covered  Check a change the last run already covers
├─ checkpoint  Start children from a checkpoint
├─ handoff  Hand the project to another agent
├─ init-again  Set up again in a project that has flows
├─ init-behavior  Commit straight after setting up
├─ init-ci  Choose where BuiltWright runs
├─ init-flat  Set up a small app with its code at the top
├─ init-own-port  Set up an app that sets its own port, or has no dev script
├─ init-port  Set up next to another project's app
├─ init-start  Set up an app that runs its production build
├─ init-untitled  Run the starter flow on a page with no title
├─ linked-folder  Work in a checkout with a link to a folder
├─ list  List the tests without running them
├─ own-servers  Run flows in parallel, each against its own server
├─ prove  Prove that a flow tests the change
├─ prove-build  Prove a change to an app that needs building
├─ prove-looks  Prove a change to how something looks
├─ prove-next  Prove a change to a Next.js app
├─ quick  Run the quick flows
├─ report  Report the last run's evidence
├─ reused-app  Reuse an app that's already running
├─ settle  Check where things come to rest
├─ stats  See how BuiltWright is doing
├─ subfolder  Run the affected tests of an app in a subfolder
├─ two-playwrights  Run with builtwright installed from a folder
├─ weak-checks  Find checks that don't prove what they claim
└─ wrong-port  Start an app that listens somewhere else
site  Open the website
└─ copy-install  Copy the install command
```

### `cli`: Use BuiltWright in a project

A todo app with a few flows, each worker running its own copy of it.

- `check` writes what the flows prove into PRODUCT.md

### `cli/affected`: Run only the affected tests

With no flows named, `run` picks the tests that run the code changed since the last run, plus each one's parent, and says why. It counts every page and window a test opens, keeps changes a narrower run left out, and ignores a new function until something calls it. A server-side change runs the tests whose requests ran the changed lines.

_Starts from `cli`. Slow._

- with nothing changed, nothing runs
- a change to the Clear completed handler runs only the clear flow and its parent
- a change running a named flow leaves out still runs on the next plain run
- lines that ran before a reload count: changing the checkbox handler runs the complete flow
- adding a function nothing calls runs no test
- a change to server code runs the tests whose requests ran it
- a change to server code no test ran runs no test
- a change to what only the request that checks the app is up runs runs no test
- a change to app code nothing runs asks for covers, and doesn't blame the page's inline script
- recording doesn't ask the app for a source map of the page itself

### `cli/affected-built`: Run only the affected tests of a built app

When the page runs a minified bundle instead of the source files, `run` reads the bundle's source map to see which source lines each test ran, so a change still runs only the tests it affects. Without a source map it runs everything and says to turn source maps on.

_Starts from `cli`. Slow._

- a change to the Clear completed handler runs only the clear flow and its parent
- without a source map, a change runs every test and says to turn source maps on

### `cli/affected-bundled`: Run only the affected tests of a bundled server

When a framework such as Next, SvelteKit or React Router runs the server code from a bundle it built (Next's `.next/` chunks) or from modules its dev server compiled, `run` reads their source maps to see which project lines each test's requests ran, so a server change runs only the tests it affects.

_Starts from `cli`. Slow._

- a change to a server line runs only the tests whose requests ran it
- a change to a server line no test ran runs no test
- a change to app code nothing runs doesn't blame the framework's own scripts
- a server change in a bundle with no source map runs every test and names the bundle

### `cli/affected-ts`: Run only the affected tests of a TypeScript server

When the app's server is TypeScript that a loader such as tsx compiles as Node loads it, `run` reads the source map of the code Node ran, so a server change runs only the tests whose requests ran the changed lines, and a change to types alone runs none.

_Starts from `cli`. Slow._

- a change to a server line runs only the tests whose requests ran it
- a change to a server line no test ran runs no test
- a change to types alone runs no test

### `cli/base-url`: Check a deployed copy of the app

`run --base-url` tests an app that's already deployed, such as staging. The local changes don't say what changed there, so it runs every flow.

_Starts from `cli`._

- a local run records what each test runs
- with nothing changed locally, it still runs every flow against the deployed URL, minus those that write
- once the deployed copy is gone, a plain run starts the local app again
- a plain run starts the app even when the last run saved another config's URL

### `cli/check-covered`: Check a change the last run already covers

`check` says when the last flow run already covers the change, instead of asking for a run that just happened.

_Starts from `cli`._

- right after a passing run of the changed flow, `check` says it's covered
- after another app change, it asks for a run again

### `cli/checkpoint`: Start children from a checkpoint

A flow marked `checkpoint: true` saves where it left the browser, and the tests under it start there instead of replaying the chain, until the app's code changes.

_Starts from `cli`. Slow._

- the next run starts the children from the checkpoint and they pass

### `cli/handoff`: Hand the project to another agent

The roadmap and work log live in the repo, so any agent can read where the last one stopped and carry on.

_Starts from `cli`._

- a change without a work-log entry fails `check`
- an entry that still has its TODO fails too, and a filled-in one passes
- a `log` of several sentences is a title and its note
- `status` tells the next agent the plan, the latest work and what isn't verified
- on the branch it compares against, `status` just names the branch

### `cli/init-again`: Set up again in a project that has flows

Running `init` in a project whose flows are already written, but whose PRODUCT.md is missing, writes a PRODUCT.md that lists those flows and the app the config starts, so `check --ci` passes on the next commit.

_Starts from `cli`._

- PRODUCT.md lists the flows that are already there
- PRODUCT.md runs the app the way the config does
- check --ci finds PRODUCT.md up to date

### `cli/init-behavior`: Commit straight after setting up

`init` writes the starter flow into the Behavior section of PRODUCT.md, so a commit made right after it passes `check --ci`, and the first change's behavior diff doesn't list the starter flow as new.

_Starts from `cli`._

- PRODUCT.md lists the starter flow and its check
- check --ci finds PRODUCT.md up to date

### `cli/init-ci`: Choose where BuiltWright runs

Setup gives every checkout local pre-merge instructions. GitHub Actions requires an explicit opt-in.

_Starts from `cli`._

- init asks agents to run the full suite locally before merging and creates no workflow
- init --ci adds the GitHub Actions workflow
- local setup flags an existing workflow and preserves custom edits even with --force

### `cli/init-flat`: Set up a small app with its code at the top

An app whose `server.js` and `app.js` sit next to its `package.json` gets them counted as app code, so `check` asks for a flow when they change, and its packages stay out of git.

_Starts from `cli`._

- init counts the files at the top as app code, and leaves out tool configs
- check asks for a flow when app.js changes
- init keeps node_modules out of git in a project that doesn't ignore it yet

### `cli/init-own-port`: Set up an app that sets its own port, or has no dev script

`init` reads the port from the framework's config or the app's own server file, so the first `run` finds the app instead of waiting 2 minutes at the framework's usual port. A folder of plain HTML gets a file server, and an app nothing can start gets told so.

_Starts from `cli`. Slow._

- init uses the port vite.config.ts sets for the dev server
- init uses the port a Node server falls back to, and the first run passes there
- a folder of plain HTML gets a file server, and the first run passes
- with nothing to start the app, init says to add a script

### `cli/init-port`: Set up next to another project's app

When another project's app already answers on the usual port, `init` gives this app the next free port, so its flows don't pass against the wrong app.

_Starts from `cli`._

- init says the port is taken and gives the app the next free one
- the starter flow runs against this app, not the other one

### `cli/init-start`: Set up an app that runs its production build

When the app's only script serves its production build, such as SvelteKit's `node build` or `react-router-serve`, `init` points the flows at the port that server listens on, not the framework's dev server port.

_Starts from `cli`. Slow._

- init starts node build where it listens: on 3000, or on PORT when 3000 is taken
- the starter flow passes against the production server

### `cli/init-untitled`: Run the starter flow on a page with no title

The starter flow `init` writes passes on any app whose home page shows something, with or without a `<title>`, and fails on a blank page.

_Starts from `cli`. Slow._

- the starter flow passes on a page that has a heading and no title
- it fails when the page is blank

### `cli/linked-folder`: Work in a checkout with a link to a folder

An untracked link to a folder, like a shared data or cache folder, doesn't break `check` or `run`.

_Starts from `cli`._

- `check` reads past the link

### `cli/list`: List the tests without running them

Playwright's `--list` names the tests that would run, and leaves the last run's evidence as it was.

_Starts from `cli`._

- it names each test, through builtwright or Playwright itself
- the last run's evidence is still there

### `cli/own-servers`: Run flows in parallel, each against its own server

With `{port}` in `app.url`, each worker starts its own copy of the app and signs in to it.

_Starts from `cli`. Slow._

- the setup signs in to every copy, and all the flows pass
- two flows running at once don't see each other

### `cli/prove`: Prove that a flow tests the change

`prove` runs the changed flows against the app from before the change, where they should fail.

_Starts from `cli`._

- a flow that checks the change fails without it
- a flow that only claims to check it is called out
- a flow whose checks didn't change isn't counted against it
- the project is left as it was

### `cli/prove-build`: Prove a change to an app that needs building

`prove.build` builds the old version first, so `prove` works where git doesn't keep everything the app runs.

_Starts from `cli`._

- without a build step, `prove` says how to add one
- with one, the old version is built and the flow fails there

### `cli/prove-looks`: Prove a change to how something looks

Screenshot baselines are kept with the flows, so they're committed and `prove` compares the old app with them.

_Starts from `cli`._

- the baselines are saved next to the flows, where git keeps them
- a picture of the change doesn't match the old app
- a picture of something unchanged matches it, so it isn't counted as proof

### `cli/prove-next`: Prove a change to a Next.js app

Next.js won't load packages linked from outside its folder, so `prove` gives the old version its own copy of `node_modules` there.

_Starts from `cli`._

- the old version starts, and the flow fails there
- the project keeps its packages, and no old copy is left

### `cli/quick`: Run the quick flows

`run --quick` leaves out the flows marked `slow`, and whatever is under them.

_Starts from `cli`._

- a quick run skips the slow flow and says so
- a full run includes it

### `cli/report`: Report the last run's evidence

`report` prints the last run as markdown for a PR, and says so when the code changed after that run.

_Starts from `cli`._

- right after a run, the evidence stands on its own
- after an app change, it says the evidence is older than the code

### `cli/reused-app`: Reuse an app that's already running

With a fixed port and the app already up, `run` says whose app it is and whether it started before the code changed, and `prove` says how to start the old version beside it.

_Starts from `cli`._

- an app started in another folder is named, with how to stop it
- its own app that's older than the code is called stale
- prove names the app in its way and how to start the old version beside it

### `cli/settle`: Check where things come to rest

A check waits for the page's animations to end before it runs, so a check that measures a panel sliding in reads where the panel stops, not wherever it happened to be.

_Starts from `cli`._

- a check that measures a sliding panel reads where it stops

### `cli/stats`: See how BuiltWright is doing

Every command appends its timing and results to a usage log on this machine, which `stats` sums up across projects. Nothing is sent anywhere, and `stats off` stops it.

_Starts from `cli`._

- each command records its duration, project and result, with a span per test
- `stats` sums up the commands, runs, tests and errors
- an error that leads into more keeps the reason
- two checkouts with the same name show apart, by their folders
- after `stats off` nothing more is recorded

### `cli/subfolder`: Run the affected tests of an app in a subfolder

In a repo whose app sits in a subfolder, such as a monorepo, `run` sees every edit to it, even next to a link to a folder and in files with accented names. An edit that breaks the app fails instead of reading as nothing to run.

_Starts from `cli`. Slow._

- an edit that breaks the page, on top of an earlier edit, runs its test and fails
- with the page fixed, the failed test runs again and passes, and then nothing is left to run

### `cli/two-playwrights`: Run with builtwright installed from a folder

When the project and builtwright load different copies of Playwright, as after `npm link` or a `file:` install, `run` says so and how to fix it, instead of Playwright's bare error.

_Starts from `cli`._

- `run` names both copies and says to install builtwright from npm

### `cli/weak-checks`: Find checks that don't prove what they claim

_Starts from `cli`._

- `check` names flows that do the same thing under different names
- `run` names a check that passed without asserting anything

### `cli/wrong-port`: Start an app that listens somewhere else

When `app.command` starts the app on another port than `app.url` (a dev server's own default), `run` says so and how to point them at the same port, instead of only timing out.

_Starts from `cli`._

- `run` says nothing answered at the app's URL and how to make the app listen there
- with `{port}` in the URL and a fixed port in the command, it says to use `{port}` there too

### `site`: Open the website

The website says what BuiltWright is, how an agent uses it, and how to start.

- the headline says it's browser tests for AI-written code
- the install command is ready to copy
- getting started shows the install commands and what to ask the agent

### `site/copy-install`: Copy the install command

_Starts from `site`._

- the command is on the clipboard, and the page says so

<!-- builtwright:behavior:end -->
