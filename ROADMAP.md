# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Publish 0.3.0 (Bryce; it now also has server coverage for Next, SvelteKit and React Router dev servers, the `init` port fix, `--base-url` running every flow, the `log` split, server coverage for per-worker Node apps, the `init` fixes for flat apps, `prove` naming the app in its way, `stats` keeping error reasons, and server coverage that no longer hangs tsx apps and reads their TypeScript line by line, checks that wait for animations to end, and `run` no longer stuck on the last `--base-url`), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.
- After 0.3.0 is in the studio projects: read `stats` again to see how many `prove` passes were real (new `prove.unchanged` and `prove.expect_fail` counts), how often `run` reuses a stale or foreign app, and why makehouse's `prove` keeps failing (errors now keep their reason).
- Don't count what the request that checks the app is up runs (`app.url`) for every test. It matters more now that framework servers count: in Next, SvelteKit and React Router dev servers alike, the home page's server code ends up in every test's record, so a change to it runs every test. Keep module set-up lines (imports, declarations) for every test, and function bodies only for the tests that run them.

## Next

- Server coverage for framework apps run from a production build (`next build && next start`, SvelteKit's `node build`, `react-router-serve`): the dev servers work (Next's `.next/dev` chunks, Vite's modules), but production server bundles may have no source maps unless turned on (Next: `experimental.serverSourceMaps`). Try each, and say how to turn maps on when a server bundle has none.
- Try checkpoints in a project whose slow flows sit under a slow parent, and measure the difference (Atlas's don't: its slow flows' parent takes under a second).

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
