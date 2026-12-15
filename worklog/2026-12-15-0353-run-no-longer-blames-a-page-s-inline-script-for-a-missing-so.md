# run no longer blames a page's inline script for a missing source map

_2026-12-15 03:53 UTC on `studio`_

When server code no test ran changed, run's message said the page runs built scripts with no source map and named the page itself (/todos?list=legacy): an inline <script> in the HTML has the page's URL, so it was taken for a bundle. Inline scripts at a page's own URL are no longer counted as built, so the message asks for covers as it should. Found when the self-test's fixed-url run printed the wrong advice. New check in cli/affected and an assertion in the self-test; the check failed before this change (prove --base HEAD).
