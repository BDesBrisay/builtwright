# A plain run reads the config again before saying nothing answers

_2026-12-18 16:45 UTC on `studio`_

From the studio lead: in bdesbrisay.github.io and project-atlas worktrees, .builtwright/settings.json held a baseURL (127.0.0.1:18473, :4391) and startsApp:false saved by 0.2.0 after a --base-url run, or by a run with -c and another config. A plain run then failed with 'Nothing answers' although the config starts the app. The --base-url half was already fixed on main for new saves (1eebb25), but a settings file 0.2.0 wrote, or one from -c, still decided the run. run now re-reads the config when the saved settings say it starts nothing and nothing answers at the saved URL, before giving up (not in CI). Proof: new check in cli/base-url that writes such a settings file; prove fails on origin/main. Not done: -c still shares .builtwright/ with the default config, so the two overwrite each other's records.
