# Make local pre-merge verification the default

_2026-12-18 08:52 UTC on `main`_

A default setup generated a GitHub Actions workflow that used hosted minutes and uploaded browser evidence. The CLI now creates that workflow only with init --ci. Existing workflows are preserved with a notice, and --no-ci still works. Generated agent instructions call for a full local run and check on the latest PR commit before merging. The cli/init-ci flow caught the old default with prove. A fresh project using the packed CLI also verified the instructions in both AGENTS.md and CLAUDE.md. This change will reach npm users with the next release.
