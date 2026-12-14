# Quick runs on BuiltWright itself

_2026-12-14 03:28 UTC on `studio`_

Tried quick runs on BuiltWright itself. `run --all --quick` ran 10 of 14 flows in 22s instead of 74s. `cli/handoff` (5s), `cli/stats` (15s) and `cli/quick` (16s) are not really slow: they only crossed 20s when 3 workers shared the machine with other agents, so they stay unmarked. The four marked slow (affected, affected-built, checkpoint, own-servers) are the slow ones.
