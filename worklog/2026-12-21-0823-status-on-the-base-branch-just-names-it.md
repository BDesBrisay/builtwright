# status on the base branch just names it

_2026-12-21 08:23 UTC on `studio`_

On main with no remote, status said 'On main, 0 commits ahead of main', which reads like a bug to a new user (found trying init, status, run, report on a fresh Vite app). Now it says 'On main.' The handoff flow checks it, and prove shows it failing on the old code. Also fixed main's red CI: the README's report row wasn't formatted, so lint failed.
