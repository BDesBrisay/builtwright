# stats tells apart projects that share a name

_2026-12-13 15:31 UTC on `studio`_

`stats` listed atlas-web-game and musish twice each with nothing to tell the rows apart: a checkout and its studio worktree (or another copy) have the same package name but different ids. Projects that share a name now show the end of their folder path, starting above a folder named after the project: 'musish (repos/musish)' and 'musish (worktrees/musish)'. The Slowest, Flakiest and Failing tables use the same labels; `--json` gets a `label` per project.

- New check in cli/stats: a span from another checkout with the same name shows as 'todos (worktrees/todos)'. It failed before this change (prove).
