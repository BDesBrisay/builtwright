# stats keeps the reason behind errors that lead into more

_2026-12-15 16:00 UTC on `studio`_

Reading `stats` this cycle, the most common `prove` error was "Couldn't run the flows against origin/main:" (6 times, mostly makehouse, every cycle), with nothing after the colon: the usage log kept only an error's first line, and these messages put the reason on the lines below. So the log couldn't say why makehouse's `prove` keeps failing.

When an error's first line ends with a colon, the log now adds the line below it that says what went wrong (the first that mentions an error, a failure, a timeout or "not found", else the first non-empty one), still capped at 200 characters. `stats` groups errors by that message, so different reasons now show as different rows.

Proved by a new check in `flows/cli/stats.flow.ts` (a broken flow file, then a plain `run`), which fails on HEAD before this change, and unit tests for `errorSummary`.

Left: past entries keep only their first line.
