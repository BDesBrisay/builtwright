# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Publish 0.3.0 (Bryce; it now also has local pre-merge verification by default, server coverage for Next, SvelteKit and React Router dev servers, the `init` port fix, `--base-url` running every flow, the `log` split, server coverage for per-worker Node apps, the `init` fixes for flat apps, `prove` naming the app in its way, `stats` keeping error reasons, and server coverage that no longer hangs tsx apps and reads their TypeScript line by line, checks that wait for animations to end, `run` no longer stuck on the last `--base-url`, and the readiness request no longer counted for every test), then move studio projects with visual checks to `toHaveScreenshot`, and turn on `build.sourcemap` in bryce.city and makehouse so their plain runs pick tests.
- After 0.3.0 is in the studio projects: read `stats` again to see how many `prove` passes were real (new `prove.unchanged` and `prove.expect_fail` counts), how often `run` reuses a stale or foreign app, and why makehouse's `prove` keeps failing (errors now keep their reason).
- Server coverage for SvelteKit's `node build` and `react-router-serve` production builds. Next's is done: `next build` (Turbopack) maps its server chunks and picks tests out of the box; `next build --webpack` needs `experimental.serverSourceMaps`, and `run` now names the unmapped server bundle and says how to turn maps on. Check the Vite-built servers write maps with `build.sourcemap` and pick tests the same way.

## Next

- Try checkpoints in a project whose slow flows sit under a slow parent, and measure the difference (Atlas's don't: its slow flows' parent takes under a second).

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
