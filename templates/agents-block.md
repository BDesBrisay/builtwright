<!-- builtwright:start -->
## Verify every change with builtwright

This project proves every change end to end, in a real browser, and keeps a work log so any agent can pick it up.{{where}}

**Start with `npx builtwright status`.** It prints where the project stands, the roadmap, the latest work and what the product is. When a task changes the app:

1. **Read `{{prefix}}PRODUCT.md` first.** It says what the product is, how it's built and how to run it. Its Behavior section lists every flow the app must keep passing.
2. **Prove the change with a flow.** A new feature gets a new flow under `{{prefix}}{{flowsDir}}/`; a changed feature updates its flow's checks; a bug fix gets a check that would have caught the bug. Read `{{prefix}}{{flowsDir}}/AGENTS.md` before writing one.
3. **Run the flows**: `npx builtwright run`. With no flows named, it runs only the tests your changes since the last run can affect, plus each one's parent and anything that failed, and says why; `npx builtwright run <flow-id>` runs one subtree. It starts the app when the config has an `app.command` and nothing is running yet. Fix the app or the flow until they pass. Never weaken or delete a check to get a pass.
4. **Prove it**: `npx builtwright prove` runs the changed flows against the app from before your change. One that passes there doesn't prove the change, so make its checks assert what their names say.
5. **Log it**: `npx builtwright log "<what you did>"`, then fill in the file: what changed and why, what didn't work, and what's left. Bring `{{prefix}}ROADMAP.md` up to date. The next agent knows only what you write down.
6. **Check**: `npx builtwright check`. It regenerates the Behavior section of `PRODUCT.md`, and fails when app code changed but no flow or work-log entry did.
7. **Keep `PRODUCT.md` true.** When the architecture, setup, roles or conventions change, update those sections in the same change.
8. **Before merging a PR**, run `npx builtwright run --all` locally on the latest PR commit, then `npx builtwright check`. Merge only when both pass. Repeat after any new commits.
9. **Show the evidence.** Include `npx builtwright report --summary` in your reply. Keep screenshots and traces local. Only add or enable a GitHub Actions workflow for BuiltWright when the user explicitly requests it.

A change with no user-visible effect (a refactor, a dependency bump) needs no flow. Say why in your summary, and add a `No-Flow: <reason>` line to the commit message.
<!-- builtwright:end -->
