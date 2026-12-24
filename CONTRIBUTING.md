# Contributing to BuiltWright

To work on BuiltWright itself, clone the repository and run these commands from its root with Node 22.

```sh
npm ci
npx playwright install chromium
npm run verify
```

Start with `npx builtwright status` (after `npm run build`): it says where the project stands and what the last change was. BuiltWright verifies itself, so a change to `src/` or `templates/` needs a flow and a work-log entry; `AGENTS.md` has the steps.

Verification runs Biome, TypeScript, the unit tests and a browser self-test. On Linux, use `npx playwright install --with-deps chromium` to install the browser's system dependencies.

Flow discovery and execution live in `src/`, CLI commands in `src/cli/`, and generated project files in `templates/`. The todo app under `selftest/fixture/` exercises sign-in, parent flows and a counter regression. To keep a self-test workspace for inspection, build with `npm run build` and run `node selftest/run.mjs --keep`.

## Issues

For a bug report, include the CLI version, the command, what you expected and the smallest flow that reproduces the problem. Check any screenshots or traces for private application data before attaching them to a public issue. Report security problems privately, as `SECURITY.md` says.

## Pull requests

1. For anything bigger than a small fix, open an issue first, so you don't build something that won't be merged.
2. Fork the repository and start a branch from the latest `main`. Keep each pull request to one change.
3. Run `npm run verify`, then open the pull request against `main`. Describe the change and how you tested it.

CI on your first pull request waits until the maintainer approves the run. Only the maintainer (@BDesBrisay) merges into `main` and publishes releases.

## Website

The public website is served from `docs/` on `main`. To preview it, run `python3 -m http.server --directory docs 8000` and open `http://localhost:8000/`.
