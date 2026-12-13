# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Trying the work log, quick runs and per-worker servers on BuiltWright itself. Quick runs flag `cli/handoff`, `cli/stats` and `cli/quick` as over 20s: decide which are really slow.
- `stats` findings (2026-12-12): of 9 affected-only runs that ran everything, 7 were first runs and the rest were apps serving a built bundle; bundles with source maps are now read (2026-12-13). Next: why 11 flows passed without their change in `prove` (show which changed checks still pass on the old app).
- Publish 0.3.0 (Bryce), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.

## Next

- Use them in a real project with slow, stateful flows, and measure the difference.

- Measure affected-only runs and checkpoints on Atlas now that its four selection gaps are fixed.
- See which server code each test runs (Node's coverage in the app process), so `covers` is only needed where that can't work.

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
