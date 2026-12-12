# Took 'publish to npm' off the roadmap: builtwright 0.2.0 is already on npm (latest). Checked lint, types, unit tests, selftest and all 11 flows pass.

_2026-12-12 15:14 UTC on `studio`_

The roadmap still listed "publish the package to npm", but `builtwright@0.2.0` is already on npm as `latest` (published 2026-12-11), so that line is gone. Nothing in the code changed.

Checked from a clean install: lint, types, unit tests, the self-test and all 11 flows pass.

What's left:

- Local-usage recording is on by default and ships in 0.2.0. Decide whether that is what you want for outside users, or whether it should be opt-in.
