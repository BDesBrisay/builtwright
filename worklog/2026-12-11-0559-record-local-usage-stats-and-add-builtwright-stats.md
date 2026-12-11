# Record local usage stats and add builtwright stats

_2026-12-11 05:59 UTC on `claude/local-usage-stats`_

To see how BuiltWright does across real projects, every command now appends spans to `~/.builtwright/metrics/events.jsonl`, one log shared by every project on the machine. Nothing is sent over the network. `builtwright stats` sums the log up. The version goes to 0.2.0.

- `src/metrics.ts` records one `command` span per invocation: duration, exit code, user error or crash with its first line, version, Node, OS, CI, TTY, a guess at the agent (Claude Code, Cursor, Codex), the flags used (names only), and the project (package name, root and a hash of the root as its id). `run` adds its mode (affected, all, named, grep, ui), what selection picked and why, whether there was nothing to run, how the app was started, Playwright's time and the result counts. `check` adds problem and warning counts, `prove` how many flows proved their change. A `test` span per test carries its outcome, duration, retries, checkpoint and the ancestor it failed in.
- The spans use tracekit's shape from harness-lab (`trace_id`, `span_id`, `parent_id`, `name`, `kind`, `start`/`end` in epoch seconds, `duration_s`, dotted `attrs`), so the same tools can read both.
- The report now keeps each test's `retries` and `checkpoint`, which the spans need.
- `stats` shows commands with p50/p95 timings, runs by mode, affected-only selection (nothing to run, ran everything and why, picked N of M), pass/fail/flaky rates, each project, versions side by side, who ran the commands, and the slowest, flakiest and most failing tests and the errors. `--since`, `--project` and `--json` narrow or export it.
- Off with `stats off` (kept in `~/.builtwright/config.json`), `BUILTWRIGHT_METRICS=0` or `DO_NOT_TRACK=1`. Off in CI unless `BUILTWRIGHT_METRICS=1`. On a terminal, the first recorded command says where the log is. `stats` itself isn't recorded. Writing never throws, and the file is set aside past 50 MB.
- The flows and the self-test give the CLI a temporary `BUILTWRIGHT_HOME`, so testing BuiltWright doesn't fill the developer's own log.

What's left:

- Recording is on by default. That suits measuring BuiltWright on our own projects; before a wider release, decide whether it should stay on by default with the one-time notice.
- The agent guess depends on variables the agents set (`CLAUDECODE`, `CURSOR_AGENT`, `CODEX_SANDBOX`/`CODEX_HOME`), which may change.
