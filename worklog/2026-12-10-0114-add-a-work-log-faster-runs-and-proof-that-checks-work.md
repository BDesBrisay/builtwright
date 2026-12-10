# Add a work log, faster runs and proof that checks work

_2026-12-10 01:14 UTC on `claude/work-log-and-fast-runs`_

Proofwright now keeps what the next agent needs in the repo, and its runs are faster and harder to fool.

- **Switching agents:** `status` prints where the project stands; `log` adds an entry here; `check` fails when app code changes without one. Entries are separate files so that branches do not conflict.
- **Speed:** `{port}` in `app.url` gives each worker its own server, the slowest flows start first, and `run --quick` skips flows marked slow. This came from a project where one shared server made parallel flows fail, and its longest flow started last.
- **Proof:** `prove` runs changed flows against the old app, `check` finds flows that do the same thing under different names, and `run` finds checks with no assertion.

**Decided against:** flagging a flow whose assertions all appear in another flow. Two routes to the same result are often both worth testing, so it would cry wolf.

**Left:** none of it has been tried outside this repo yet. `prove` links `node_modules` into the old checkout but not ignored files such as `.env.local`, so an app that needs those will not start there.
