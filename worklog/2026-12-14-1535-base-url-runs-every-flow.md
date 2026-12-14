# run --base-url runs every flow

_2026-12-14 15:35 UTC on `studio`_

A pull request (#7) documenting staging runs had to add `--all` to `run --base-url … --read-only`: without it, a local run picked only the tests the local changes affect, so with a clean checkout it said "Nothing to run" and never touched staging. Local changes don't say what changed on a deployed app, so `--base-url` (and `BUILTWRIGHT_BASE_URL`) now run every flow, like CI; `--read-only` still skips the flows that write. The README's staging answer now says what both flags do. New flow cli/base-url; it failed before this change (prove).
