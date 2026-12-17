# The request that checks the app is up no longer counts for every test

_2026-12-17 15:27 UTC on `studio`_

It ran the home page's server code before any test, so every test's record held it; now set-up still counts for all and the request's own work only for the tests that run it.

Roadmap Now item. A worker's server coverage started with everything its app copy ran before the first test, including the request `run` makes to `app.url` to see the app is up. In Next, SvelteKit and React Router dev servers that request renders the home page, so its server code sat in every test's record and a change to it ran every test.

How: right after the app answers, the `app` fixture takes coverage (A), makes one more request to `app.url` and reads it to the end, and takes again (B). `withoutRepeats` (coverage.ts) keeps from A only the characters B didn't run: what a request does every time drops out, and what ran once (module set-up, Next's module factories, the dev server compiling the page, code only a first request runs) stays for every test. What `setup` ran while signing in still counts for every test, as before. V8 lists a function that ran before with count 0 after a take, so B's inner blocks and nested functions are exact.

Proof:

- New check in cli/affected: the fixture's `/` sends a signed-out visitor to /login, which only the readiness request does (every test is signed in); a change to that redirect line now runs nothing. `prove`: fails on origin/main at that check.
- Unit tests for `withoutRepeats`.
- Scratch Next 16 dev app (home page calls greet(), notes page calls shout(), both in app/greet.ts): a change to greet() ran 2 of 2 tests, now 1 of 2 (home); a change to shout() still runs only notes. Output in the studio report folder.

Also: the tsx-loader unit test in server-hook.test.ts failed about 1 run in 5 on a busy Mac. The app printed "ready" and exited at once, removing its socket, so a slow test process read the socket folder too late and saw none (reproduced every time with a 300 ms pause before the read). The app now waits for its stdin to close, which the test does after it looks.

Left: an app whose `setup` signs in through the home page still puts that page's request work in every test; production builds of the framework servers are next.

Follow-up: CI timed out cli/affected at 2 minutes on Node 22 and 24 (the new check's extra `run --all` pushed it over). The redirect is now split onto its own line before the flow's first `run --all`, so the check needs no extra run (73s locally, was 104s), and the flow gets 4 minutes. `prove --base 6bc8b9d` still fails at the new check.
