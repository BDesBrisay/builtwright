# Measured affected-only runs and server coverage on Atlas

_2026-12-15 16:37 UTC on `studio`_

Measured on a scratch clone of project-atlas (74 browser tests, one worker, a GPU-rendered game with a Node server; the real repo was only read). Same Mac, other agents running.

| Run                                                                | Picked                            | Time  |
| ------------------------------------------------------------------ | --------------------------------- | ----- |
| `run --all`, 0.2.0, one shared app (fixed port)                    | 74                                | 33:22 |
| `run --all`, main (0.3.0), `{port}` + server hook                  | 74                                | 32:15 |
| plain `run` after one client line (`ui/Minimap.js`), 0.2.0         | 5 (4 run the line + their parent) | 8:26  |
| plain `run` after one server line (`world/crewDispatch.js`), 0.3.0 | 2 (`crew` + its parent)           | 5:35  |

- The server hook costs nothing measurable here: the full run was a minute faster with it (noise).
- With 0.2.0 the server change would have run all 74 (no server coverage, no `covers` in Atlas). With 0.3.0 and `{port}`, server lines are recorded per test: `world.js` has 164 lines run by 8 or fewer tests, `crewDispatch.js` 58, `packages/shared/simulation.js` 169. All server files were read line by line (plain JS on disk); only `sf.sim.gz` counted whole.
- The picked runs are bounded by Atlas's slowest tests, not the selection: `crew` alone takes 5.5 min and `survey` 10 min. Checkpoints wouldn't help (their parent `residence` takes under a second); splitting those flows would.
- Switching Atlas to `{port}` took two edits (`app.url` and `PORT` in `app.env`); its `ATLAS_DATA_DIR` is shared between workers, which is fine at one worker.

Nothing in builtwright changed for this. What Atlas could take up (its own agent's call): `{port}` in its config once 0.3.0 is on npm, and splitting `survey` and `crew`.
