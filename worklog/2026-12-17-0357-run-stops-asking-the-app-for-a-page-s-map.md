# run stops asking the app for a page's .map

_2026-12-17 03:57 UTC on `studio`_

Seen in the Next scratch app's log: every test's page made the app answer GET /notes.map (and /.map for the home page) with a 404, about 235 ms each in Next dev since it renders the not-found page. sourceMapOf guessed a sibling <name>.map for any script without a sourceMappingURL comment, including a page's inline scripts, whose URL is the page's own. It now guesses only for .js, .mjs and .cjs names. Unit test: with fetch stubbed, only the .js script's map is asked for (fails before: 3 requests). The Next app's logs now show no .map requests; cli/affected, affected-built, affected-ts and affected-bundled pass.
