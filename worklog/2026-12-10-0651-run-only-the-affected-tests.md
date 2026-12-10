# Run only the tests a change affects, and start children from checkpoints

_2026-12-10 06:51 UTC on `affected`_

Agents were waiting on the whole suite for every change. On project-atlas, 63 tests took about 5 minutes even when a change touched one screen, and every test replayed its whole chain of parent flows first.

- **Affected-only runs.** Every `run` records which lines of which files each test runs in the browser (Chromium's block coverage, or the files it loads in other browsers), in `.builtwright/affected/`. A plain `run` with no flows named diffs the code against that record and runs only the tests that run a changed line, plus tests whose flow or flow helper changed, tests that failed or were skipped last time, new tests, and each picked test's parent. It says how many it picked and why. CI and `run --all` run everything.
- **Safe fallback.** When it can't tell, it runs everything and says why: the config or `package.json` changed, or an app file no test loads in the browser changed (server code). A flow's `covers: [globs]` maps those files to it. BuiltWright's own `cli` flows cover `src/**`, so a CLI change runs the CLI flows and not the website ones.
- **Checkpoints.** `checkpoint: true` on a flow saves where it left the browser the first time a test gets past it, and the tests under it start there while the code is unchanged. `checkpoint: { restore }` rebuilds server-side state the quick way. The flow's own test always replays, so the shortcut is checked every run.

**Found while dogfooding:** a checkpoint saved by one worker held that worker's port, so another worker's copy of the app refused it. Checkpoints now keep the page's path, and local storage follows the host to any port.

**Decided against:** always adding the parent and siblings of a changed flow. Coverage already says which tests reach the changed code; the parent is added so the step a test starts from is checked on its own.

**Left:** measure both on project-atlas once Bryce says go. Server code still needs `covers`; recording Node's coverage per test would remove that. Atlas's checkpoints would need a `restore` that creates a pilot through its API, since its state lives on the server.
