# check and run survive a link to a folder

_2026-12-14 03:28 UTC on `studio`_

Reported from project-atlas: an untracked symlink to a folder crashed `check` and `run` with EISDIR in the change fingerprint. Folders and links to folders now count as empty. New flow cli/linked-folder; it failed before this change (prove).
