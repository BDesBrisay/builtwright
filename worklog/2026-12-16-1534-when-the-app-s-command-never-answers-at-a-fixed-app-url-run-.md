# When the app's command never answers at a fixed `app.url`, `run` says how to fix it

_2026-12-16 15:40 UTC on `studio`_

From the presidential-fighter report: with `app.url` on :5391 and `npm run dev` (Vite, fixed at 5173), `run` waited 120 s and printed only Playwright's "Timed out waiting 120000ms from config.webServer". The reporter now adds what ran, where it waited, and how to point them at the same port (`--port … --strictPort`, `-p`, `PORT` in `app.env`), or to fix `app.url` or `app.timeout`. Tried on a copy of presidential-fighter set to :5391. New flow cli/wrong-port (prove: fails on HEAD before the change).
