# report warns when the code changed after the run

_2026-12-19 15:39 UTC on `studio`_

From the studio lead, trying 0.3.0 on a sample app: after editing code, `report --summary` still printed the old run's green table with nothing to say it predates the change, so an agent could paste it as proof. report now compares the last run's fingerprint with the current changes and adds a warning line (full and --summary) telling you to run again. Proof: flows/cli/report.flow.ts; prove fails on origin/main. Not done: nothing.
