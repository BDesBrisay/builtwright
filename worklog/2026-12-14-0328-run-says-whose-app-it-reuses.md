# run says whose app it reuses

_2026-12-14 03:28 UTC on `studio`_

In project-atlas, `run` reused a 36-hour-old server (pid 98419) on :4191 and only said 'Make sure it's this project', so server changes since then went untested. `run` now looks up the process on the port: if it was started in another folder it says so with the pid and how to give this checkout its own port; if it's this folder's but older than the app files the coverage config covers, it names the changed files and says to restart unless it reloads on its own. It also reloads the config on the first run after it changes, so a new app.url is seen. New flow cli/reused-app; it failed before this change (prove).
