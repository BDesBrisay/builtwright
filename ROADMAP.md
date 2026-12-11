# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Trying the work log, quick runs and per-worker servers on BuiltWright itself before any other project gets them.

## Next

- Use `builtwright stats` across local projects to find what to improve: slow runs, flaky tests, affected-only runs that pick too much or fall back to everything.

- Use them in a real project with slow, stateful flows, and measure the difference.
- Publish the package to npm. The website already says `npm install -D builtwright`.

- Measure affected-only runs and checkpoints on Atlas now that its four selection gaps are fixed.
- See which server code each test runs (Node's coverage in the app process), so `covers` is only needed where that can't work.

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
