# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Publish 0.3.0 (Bryce; it now also has the `init` port fix, `--base-url` running every flow, the `log` split, server coverage for per-worker Node apps, the `init` fixes for flat apps, `prove` naming the app in its way, `stats` keeping error reasons, and server coverage that no longer hangs tsx apps and reads their TypeScript line by line, checks that wait for animations to end, and `run` no longer stuck on the last `--base-url`), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.
- After 0.3.0 is in the studio projects: read `stats` again to see how many `prove` passes were real (new `prove.unchanged` and `prove.expect_fail` counts), how often `run` reuses a stale or foreign app, and why makehouse's `prove` keeps failing (errors now keep their reason).
- Try server coverage on framework servers that build their own server code (Next, Remix, SvelteKit): their pages run from bundles in `.next/` or `build/`, which aren't project files, so `run` needs to read those bundles' source maps the way it reads tsx's. (Express with tsx works: a one-line change ran 2 of 3 tests, a change to types ran none, and the hook added about 0.2 s to each copy's start and nothing measurable per request.)

## Next

- Don't count what the request that checks the app is up runs (`app.url`) for every test: on the tsx app, a change to the home page's handler ran all 3 tests because the readiness check loads the home page.
- Try checkpoints in a project whose slow flows sit under a slow parent, and measure the difference (Atlas's don't: its slow flows' parent takes under a second).

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
