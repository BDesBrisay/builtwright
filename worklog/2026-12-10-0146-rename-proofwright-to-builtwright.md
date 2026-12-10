# Rename Proofwright to BuiltWright

_2026-12-10 01:46 UTC on `claude/rename-builtwright`_

Proofwright is now BuiltWright: the npm package, the CLI, `builtwright.config.ts`, the `.builtwright/` work folder, the `BUILTWRIGHT_*` environment variables, the agent instruction block, the CI workflow and the website. The name says it's the record of how the product is built, with tests as proof, which fits the work log direction. `builtwright` was free on npm and unused on GitHub.

The install instructions now say `npm install -D builtwright @playwright/test` instead of the GitHub release tarball.

**Decided against:** reading the old `proofwright.config.ts` as a fallback. Only one project used it, and it moves in the same change.

**Left:** publish `builtwright` to npm, and rename the GitHub repo to `builtwright`.
