# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Publish 0.3.0 (Bryce; it now also has the `init` port fix, `--base-url` running every flow, the `log` split, server coverage for per-worker Node apps and the `init` fixes for flat apps), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.
- After 0.3.0 is in the studio projects: read `stats` again to see how many `prove` passes were real (new `prove.unchanged` and `prove.expect_fail` counts) and how often `run` reuses a stale or foreign app.
- Measure affected-only runs and checkpoints on Atlas now that its four selection gaps are fixed.

## Next

- Use them in a real project with slow, stateful flows, and measure the difference.
- Try server coverage on real framework servers (Express with tsx, Next, Remix, SvelteKit): read TypeScript through source maps instead of counting the whole file, and measure what the hook costs in startup and request time.

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
