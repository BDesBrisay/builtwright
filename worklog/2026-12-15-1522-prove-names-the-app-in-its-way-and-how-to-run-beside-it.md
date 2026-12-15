# prove names the app in its way and how to run beside it

_2026-12-15 15:22 UTC on `studio`_

Reading `stats` showed `prove` stopping at "Something is running at http://localhost:4002" in every musish cycle since 12-12 (6 times): its agent had the dev server up from this same checkout, and the message only said to stop it. With a fixed port `prove` can't start the old version while anything holds that port, but with `{port}` in `app.url` it starts the old version on a free port next to it.

The message now names the process (pid and the folder it was started in, from the same `serverAt` that `run` uses) and gives the `{port}` form of the configured URL: `url: "http://localhost:{port}"`.

Proved by a new check in `flows/cli/reused-app.flow.ts` (it fails on origin/main).

Left: musish's config still has a fixed port; its own agent can switch it.
