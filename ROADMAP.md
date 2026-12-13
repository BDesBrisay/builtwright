# Roadmap

Where the project is going, and where it is right now. Keep it short and current: what's finished moves out of here and into `worklog/`.

## Now

- Trying the work log, quick runs and per-worker servers on BuiltWright itself before any other project gets them. `prove` now works on its own changes too (`prove.build`).
- Use `builtwright stats` across local projects to find what to improve. First look (2026-12-12): 9 of 14 affected-only runs ran everything, 7 of them because no run had recorded what each test loads yet; `prove` fails 38% of the time and 9 flows passed without their change.
- Publish 0.3.0 (screenshot baselines with the flows, `prove.build`), then move studio projects with visual checks to `toHaveScreenshot`.

## Next

- Use them in a real project with slow, stateful flows, and measure the difference.

- Measure affected-only runs and checkpoints on Atlas now that its four selection gaps are fixed.
- See which server code each test runs (Node's coverage in the app process), so `covers` is only needed where that can't work.

## Later

- Show the roadmap and work log as a page, for people.
- Keep timings between CI runs, so CI starts the slowest flows first too.
- Remember screenshots from the last passing run, and show what looks different.
