<!-- proofwright:start -->
## Verify every change with proofwright

This project proves every change end to end, in a real browser.{{where}} When a task changes the app:

1. **Read `{{prefix}}PRODUCT.md` first.** It says what the product is, how it's built and how to run it. Its Behavior section lists every flow the app must keep passing.
2. **Prove the change with a flow.** A new feature gets a new flow under `{{prefix}}{{flowsDir}}/`; a changed feature updates its flow's checks; a bug fix gets a check that would have caught the bug. Read `{{prefix}}{{flowsDir}}/AGENTS.md` before writing one.
3. **Run the flows**: `npx proofwright run <flow-id>` for what you touched, then `npx proofwright run` for everything. It starts the app when the config has an `app.command` and nothing is running yet. Fix the app or the flow until they pass. Never weaken or delete a check to get a pass.
4. **Check**: `npx proofwright check`. It regenerates the Behavior section of `PRODUCT.md`, and fails when app code changed but no flow did.
5. **Keep `PRODUCT.md` true.** When the architecture, setup, roles or conventions change, update those sections in the same change.
6. **Show the evidence.** Put the output of `npx proofwright report --summary` in your reply, and the full `npx proofwright report` in the PR description.

A change with no user-visible effect (a refactor, a dependency bump) needs no flow. Say why in your summary, and add a `No-Flow: <reason>` line to the commit message.
<!-- proofwright:end -->
