# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Publish 0.3.0 (Bryce; rehearsed from the packed tarball on Dec 23, see the work log; it now also has local pre-merge verification by default, server coverage for Next, SvelteKit and React Router dev servers, the `init` port fix, `--base-url` running every flow, the `log` split, server coverage for per-worker Node apps, the `init` fixes for flat apps, `prove` naming the app in its way, `stats` keeping error reasons, and server coverage that no longer hangs tsx apps and reads their TypeScript line by line, checks that wait for animations to end, `run` no longer stuck on the last `--base-url`, the readiness request no longer counted for every test, `report` warning when the code changed after the run, `status` no longer saying "0 commits ahead of `main`" on main, `check` saying when the last run already covers the change, `init` listing its starter flow in PRODUCT.md so `check --ci` passes straight after it, `init` run again listing the flows already there, `run` saying when two copies of Playwright are loaded, `run` seeing every edit to an app in a subfolder (0.2.0 can report nothing to run on a broken app there), `init` finding the app's own port and serving plain HTML, `prove` working in Next.js apps, and the true Playwright minimum, 1.52), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.
- After 0.3.0 is in the studio projects: read `stats` again to see how many `prove` passes were real (new `prove.unchanged` and `prove.expect_fail` counts), how often `run` reuses a stale or foreign app, and why makehouse's `prove` keeps failing (errors now keep their reason).
- Try checkpoints in a project whose slow flows sit under a slow parent, and measure the difference (Atlas's don't: its slow flows' parent takes under a second).

## Next

- Nothing yet. Ideas 65 and 82 (server coverage for the app `init` sets up, which is shared, not one copy per worker) and 106–108 are with Bryce.

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
