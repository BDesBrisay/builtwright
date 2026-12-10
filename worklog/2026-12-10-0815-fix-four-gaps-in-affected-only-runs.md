# Fix four gaps in affected-only runs

_2026-12-10 08:15 UTC on `claude/affected-fixes`_

Running affected-only selection on Atlas, a real project, showed four ways it picked the wrong tests. This change fixes each one and adds a check for it in `flows/cli/affected.flow.ts`, the selftest and the unit tests.

1. **A narrower run dropped changes.** Any run moved the map's snapshot to the current code. So editing a file, running one named flow and then running plain `run` reported nothing to run. Now every run that has a map works out which tests the changes affect. The ones it doesn't run stay `pending` for the next run. Selection also treats a file as changed when any test recorded an older version of it, so the reason it gives stays precise ("runs changed lines of ...").
2. **Only the fixture's page was recorded.** Tests that opened their own context or browser recorded nothing, so a change only they ran picked no test. `coverage.ts` now has a `Recorder` that watches:
   - the fixture page and the tabs it opens,
   - pages from `browser.newContext()` and `browser.newPage()`,
   - browsers from `chromium`/`firefox`/`webkit` `.launch()`, `connect()` and `launchPersistentContext()`.

   It wraps those methods on the objects only for the length of the test, and it collects coverage before a page, context or browser closes.
3. **A reload lost the lines that ran before it.** Each load of a script is its own V8 coverage entry, and the last entry overwrote the earlier ones. The entries are now joined (`unionLines`).
4. **A new function counted as touching the lines next to it.** Those lines are often run by every test, so a new function could pick 25+ tests. Now a pure insertion that is a whole new function or method (`isNewFunction`: it starts with a declaration and its braces balance) touches nothing. Any call to the new function is its own hunk and still picks its tests. Other insertions still touch the lines around them.

Fixture changes for the selftest:

- The clear flow now clears in a second context that it opens itself.
- The complete flow reloads before it checks.

One thing went wrong along the way. Computing what's due made `run --all` load the flows first, which changed how a broken flow file was reported. When flows are named, a loading error is now ignored, so Playwright reports it as before.

What's left:

- `prove` still can't run in this repo because the old checkout has no `dist/`.
- `isNewFunction` is a line-based heuristic. A new top-level statement, or a function with a default argument that has side effects, still counts as touching its neighbors, which errs toward running more tests.
