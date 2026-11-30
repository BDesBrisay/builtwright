# Contributing to Proofwright

To work on Proofwright itself, clone the repository and run these commands from its root with Node 22.

```sh
npm ci
npx playwright install chromium
npm run verify
```

Verification runs Biome, TypeScript, the unit tests and a browser self-test. On Linux, use `npx playwright install --with-deps chromium` to install the browser's system dependencies.

Flow discovery and execution live in `src/`, CLI commands in `src/cli/`, and generated project files in `templates/`. The todo app under `selftest/fixture/` exercises sign-in, parent flows and a counter regression. To keep a self-test workspace for inspection, build with `npm run build` and run `node selftest/run.mjs --keep`.

For a bug report, include the CLI version, the command, what you expected and the smallest flow that reproduces the problem. Check any screenshots or traces for private application data before attaching them to a public issue. For a pull request, describe the change and how you tested it.

The public website is served from `docs/` on `main`. To preview it, run `python3 -m http.server --directory docs 8000` and open `http://localhost:8000/`.
