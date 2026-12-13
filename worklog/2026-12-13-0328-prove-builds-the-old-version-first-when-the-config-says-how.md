# prove builds the old version first when the config says how

_2026-12-13 03:28 UTC on `studio`_

`prove` checks out the commit before the change and runs the changed flows there, but anything git doesn't keep (a build) was missing, so the app couldn't start and every flow came back '? didn't run'. BuiltWright couldn't prove its own changes for this reason: its flows run the built CLI in `dist/`.

- New config `prove: { build: "npm run build" }`: `prove` runs it in the old checkout (with `node_modules` linked in) before the flows, and stops with the command's output if it fails.
- When flows don't run in the old version, or it can't start, `prove` now prints each one's first error line and a hint to set `prove.build`.
- BuiltWright's own config sets `prove.build`. `builtwright prove --base main` on this branch now builds main and reports both new flows failing without their change.
- New flow `cli/prove-build`: an app that reads a file its gitignored build writes. Without `prove.build`, `prove` fails with the hint; with it, the old version is built and the tagline flow fails there. It failed before this change.

Left: the makehouse case (the flow server script itself is new in the change) still can't be proved against the old commit; `--base` at a commit that has it works.
