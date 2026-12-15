# init keeps node_modules out of git

_2026-12-15 03:25 UTC on `studio`_

Setting up a project new to git wrote a .gitignore with only .builtwright/, so the first git add -A after init committed about 600 package files (it happened in the sample app this cycle). When the folder has a package.json and git doesn't already ignore node_modules, init now adds node_modules/ to the .gitignore it writes. A project whose own or parent .gitignore covers it is left alone. New check in cli/init-flat; it failed before this change (prove --base HEAD).
