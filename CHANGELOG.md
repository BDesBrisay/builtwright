# Changelog

## 0.3.0

- **A `check` waits for the page's animations to end.** A check that measured something sliding in (`boundingBox()` right after a click) read wherever it happened to be, so it passed or failed by timing, and `prove` could say a check passed without the change when it didn't. Each `check` now waits up to 2s for running animations and transitions that end (not spinners) before it runs.
- **Screenshot baselines live with the flows.** `expect(locator).toHaveScreenshot()` now saves to `flows/__screenshots__/`, not the gitignored `.builtwright/`, so baselines get committed, CI compares against them, and `prove` can show that a canvas, chart or color looks different without the change. Before, `prove` counted a missing baseline as proof, even for a picture of something the change didn't touch. Baselines saved by 0.2.0 aren't moved: re-create them with `npx builtwright run <flow> -- --update-snapshots`.
- **`prove.build`.** `prove: { build: "npm run build" }` in the config builds the old version before `prove` runs its flows there, for apps that need building. When the old version can't run, `prove` now prints why and suggests it.
- **Affected-only runs read source maps.** Apps that serve a built bundle (`vite build`, webpack, rolldown) used to run every test on a plain `run`, since no test seemed to load the source files. `run` now maps the code each test ran back to source lines through the bundle's source map (inline, linked, or `<bundle>.map`). Without a map, it says to turn on `build.sourcemap`.
- **Affected-only runs see server code.** When each worker starts its own copy of the app (`{port}` in `app.url`) and the server is Node, `run` records the server lines each test's requests ran, so a server-only change runs just the tests that ran it instead of every test, with no `covers` needed. TypeScript run through a loader such as tsx counts line by line, through the source map of the code Node ran. A shared app still needs `covers`, and `run` now says `{port}` would let it tell.
- **Server coverage works with Next.js, SvelteKit and React Router (Remix) dev servers.** Their server code runs from chunks Next builds into `.next/` or modules Vite compiles, which `run` didn't see, so a server-only change ran every test and suggested source maps for the wrong scripts. `run` now reads those chunks' source maps (index maps too, as Turbopack writes them) and Vite's module paths, so the change runs just the tests whose requests ran it. A server you bundle yourself counts the same way when the bundle has a source map beside it.
- A page script whose source map names only the framework's own files (Next's runtime chunks) no longer counts as "a built script with no source map" when `run` explains why it runs every test.
- `run` no longer asks the app for `<page>.map` (`/notes.map`, `/.map`) for a page's inline scripts on every test. Each was a 404 in the app's log, and in Next's dev server a not-found page to compile.
- When server code no test runs changes, `run` no longer says the page runs built scripts with no source map just because the page has an inline `<script>`.
- `stats` keeps the reason behind an error whose first line ends in a colon ("Couldn't run the flows against main: Error: Timed out…"), instead of only the first line.
- `stats` tells apart projects that share a name, such as a checkout and its worktree.
- **`prove` says which checks don't prove the change.** A flow that passes on the old app now names its new or changed checks that pass there too. A flow whose checks didn't change (only its wording or setup did) and subjects that are expected to fail are no longer counted as passing without the change.
- **`run` says whose app it's reusing.** When something already answers at a fixed `app.url`, `run` now says if it was started in another folder (with its pid), or started before the app's code last changed, instead of always "Make sure it's this project". It also notices a changed `app.url` on the first run after the config changes.
- When something holds a fixed `app.url`, `prove` now names it (pid and folder) and gives the `{port}` form of the URL, so the old version can start beside it, instead of only "Stop it".
- `check` and `run` no longer crash with EISDIR when the checkout has an untracked link to a folder.
- **`init` gives the app its own port when another project's app holds the usual one.** Before, it only warned and wrote the taken port, so the starter flow passed against the other app. Now the config gets the next free port (`PORT` in `app.env`, plus `--port` for frameworks that take one).
- **`run --base-url` runs every flow.** Local changes don't say what changed on a deployed app, so a staging run no longer stops at "Nothing to run" or picks only locally affected tests.
- After a `run --base-url`, the next plain `run` starts the app again. It used to keep the deployed URL and say "Nothing answers at … and the config doesn't start the app" until `.builtwright/settings.json` was deleted.
- When `app.command` never answers at a fixed `app.url` (often a dev server on its own default port, like Vite's 5173), `run` now says so and how to put them on the same port, instead of only "Timed out waiting 120000ms from config.webServer".
- **`init` counts code at the top of the folder.** A small app with `server.js` and `app.js` next to its `package.json` used to get `coverage.include` of only `index.html`, so `check` let changes to them through without a flow. `init` now lists the source files at the top too, leaving out tool configs like `vite.config.js`.
- `init` adds `node_modules/` to `.gitignore` when nothing ignores it yet, so the first `git add -A` in a new project doesn't commit its packages.
- `log "<title>"` with several sentences takes the first as the title and the rest as the entry's note.

## 0.2.0

- Local usage stats and `builtwright stats`.
- Affected-only runs, checkpoints, quick runs and per-worker servers; the work log and `status`; the rename from Proofwright.
