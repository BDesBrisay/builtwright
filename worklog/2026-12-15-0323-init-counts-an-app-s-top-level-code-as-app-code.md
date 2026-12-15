# init counts an app's top-level code as app code

_2026-12-15 03:23 UTC on `studio`_

A small app with server.js and app.js beside its package.json (no src/) got coverage.include of just index.html, so check passed when app.js changed with no flow change. Found by setting up a fresh notes app with the packed 0.3.0. init now lists every source file at the top of the folder (js/ts/jsx/tsx/vue/svelte/css/html), leaving out tool configs such as vite.config.js and eslint.config.js, dotfiles, type declarations and tests. New flow cli/init-flat; it failed before this change (prove).
