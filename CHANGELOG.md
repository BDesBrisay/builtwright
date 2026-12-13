# Changelog

## 0.3.0

- **Screenshot baselines live with the flows.** `expect(locator).toHaveScreenshot()` now saves to `flows/__screenshots__/`, not the gitignored `.builtwright/`, so baselines get committed, CI compares against them, and `prove` can show that a canvas, chart or color looks different without the change. Before, `prove` counted a missing baseline as proof, even for a picture of something the change didn't touch. Baselines saved by 0.2.0 aren't moved: re-create them with `npx builtwright run <flow> -- --update-snapshots`.
- **`prove.build`.** `prove: { build: "npm run build" }` in the config builds the old version before `prove` runs its flows there, for apps that need building. When the old version can't run, `prove` now prints why and suggests it.
- **Affected-only runs read source maps.** Apps that serve a built bundle (`vite build`, webpack, rolldown) used to run every test on a plain `run`, since no test seemed to load the source files. `run` now maps the code each test ran back to source lines through the bundle's source map (inline, linked, or `<bundle>.map`). Without a map, it says to turn on `build.sourcemap`.
- `stats` tells apart projects that share a name, such as a checkout and its worktree.

## 0.2.0

- Local usage stats and `builtwright stats`.
- Affected-only runs, checkpoints, quick runs and per-worker servers; the work log and `status`; the rename from Proofwright.
