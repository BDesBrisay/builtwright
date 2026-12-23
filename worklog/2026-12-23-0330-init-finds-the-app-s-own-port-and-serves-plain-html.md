# init finds the app's own port, and serves plain HTML

_2026-12-23 03:30 UTC on `studio`_

Found in the same fresh-app try. `init` wrote the framework's usual port even when `vite.config.ts` set another, or a Node server's file fell back to its own (`process.env.PORT || 4000`), so the first `run` waited 2 minutes and failed. And the README says plain HTML works, but a folder with only `index.html` got `npm run dev`, a script it doesn't have.

Now `detect` reads `port` from the dev server section of the Vite, Nuxt, Astro and Vue CLI configs (as text, skipping comments and nested blocks such as `server.hmr.port`), and from the server file a Node script runs, unless a front end starts beside it. A number passed straight to `listen` counts as fixed, so `init` doesn't offer to move the app. A `--port` in the script still wins. With no script and an `index.html` (or `public/index.html`), the config serves the folder with `python3 -m http.server`, whose per-request log is dropped so it doesn't fill the run's output. `js/`, `css/` and `assets/` count as app code. When nothing can start the app, `init` says to add a script. New flow cli/init-own-port, plus unit tests.

Left: a port set in `angular.json`, a `.env` file or a variable isn't read; the run's "nothing answered" message still covers those. The Windows form of the file server (`python`, `2>NUL`) is untested.
