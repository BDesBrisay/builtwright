# Rehearse the 0.3.0 release

_2026-12-23 21:14 UTC on `studio`_

Packed main and used the tarball the way a new user would: `npm install`, `init`, `run`, `prove`, `log`, `check` in new Vite, Next.js 16, SvelteKit and plain HTML projects, a pnpm workspace, and on the oldest Node (20.19) and Playwright it claims to support. Then upgraded a project set up with 0.2.0 from npm. What it found, all fixed here:

- `prove` never worked in a Next.js app. Turbopack refuses a `node_modules` linked from outside its folder, so the old version didn't answer and `prove` gave up after 2 minutes. Next projects now get a copy (copy-on-write where the disk can; 6 s for 400 MB under load). The first try tripped the two-copies-of-Playwright guard, because it compared the project's Playwright with the running CLI's, not with the builtwright the project's config imports. It compares with that one now, and the flow uses real packages instead of links, so it would catch this.
- The stated Playwright minimum, 1.45, was wrong: `TestResult.annotations` came in 1.52, and before it the reporter crashed and `run` exited 0 with "0 passed". The peer range, README and a check in `run` say 1.52.
- The starter flow asserted a `<title>`, which a new SvelteKit app doesn't have. It asserts that some text or picture is visible, so a blank page still fails.
- `--list` replaced the last run's evidence with "0 passed".
- The advice to put `{port}` in `app.url` didn't mention the fixed port `init` writes when it moves an app. The timeout does now.
- The README said `CLAUDE.md` always imports `AGENTS.md`; `init` only writes it when the project already uses Claude Code. The README and `init` say how to add it.

The changelog has upgrade steps, followed as written on the 0.2.0 project. `npm publish --dry-run` packs 76 files.

Left: publishing is Bryce's, and needs `npm login` first (this Mac isn't signed in to npm). `v0.3.0` pushes to the existing release workflow, which makes the GitHub release; it publishes to npm only when an `NPM_TOKEN` secret exists, and there is none, so publish first and tag after. Not rehearsed: Windows, Yarn and Bun.
