# check says when the last run already covers the change

_2026-12-21 08:36 UTC on `studio`_

Right after a passing run that covered the change, check still said 'Verify with npx builtwright run ...', asking a new user for the run they had just done. Now it says 'the last flow run covers this change', and asks for a run only when the code changed after it or the run missed a changed flow. New flow cli/check-covered; prove shows it failing on the old code. Full suite 27/27 and selftest pass.
