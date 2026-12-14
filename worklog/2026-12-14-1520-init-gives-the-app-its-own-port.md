# init gives the app its own port

_2026-12-14 15:20 UTC on `studio`_

Trying `init` as a new user in a sample app while another project (huddlez) held :3000: `init` warned, but still wrote :3000 into the config, and `run` then passed the starter flow against huddlez. Now, when the app on the usual port was started in another folder, `init` writes the next free port into the config (`PORT` in `app.env`, plus `--port` for frameworks that take one) and says whose app holds the usual port. If the dev script sets its own port, or the owner can't be told (Windows, no lsof), it only warns, as before. New flow cli/init-port; it failed before this change (prove).
