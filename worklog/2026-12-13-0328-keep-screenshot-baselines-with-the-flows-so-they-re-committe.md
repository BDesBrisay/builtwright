# Keep screenshot baselines with the flows, so they're committed and prove can use them

_2026-12-13 03:28 UTC on `studio`_

`expect(locator).toHaveScreenshot()` saved its baselines in `.builtwright/flows.spec.ts-snapshots/`, which `init` gitignores. So the baselines never reached git or CI, and `prove` ran the old app with no baseline at all: every screenshot check failed there as 'missing', and `prove` reported it as proof, even a picture of something the change didn't touch. That is why canvas visuals (presidential-fighter) couldn't be proved.

- `src/config.ts` sets `snapshotPathTemplate` to `flows/__screenshots__/<test>/<name>-<platform>.png`. `prove` already copies the flows directory into the old checkout, so the baselines come along.
- New flow `cli/prove-looks`: a red heading (no text changes) and an unchanged Add button, each checked by `toHaveScreenshot`. The baselines land under `flows/__screenshots__/` and are untracked (not ignored); `prove` says the heading fails without the change and the button passes. It failed before this change.
- README, `flows/AGENTS.md` and its template say where baselines live and to commit them.

Left: baselines saved by older versions in `.builtwright/` are orphaned; a project re-creates them with `run <flow> -- --update-snapshots`. Baselines are per platform (darwin, linux), so CI on Linux needs its own.
