# run sees every edit to an app in a subfolder

_2026-12-23 03:30 UTC on `studio`_

Found by setting up a Vite app in `apps/web` of a fresh npm-workspaces repo. After the first run, an edit that broke the page read as "Nothing to run", exit 0, and `check` counted it as run. `git hash-object --stdin-paths` reads paths from the top of the repo even when called in a subfolder, so it failed on the first file and every changed file lost its blob id; the first edit was still seen (it differed from git's index), but the snapshot then held nothing to compare the next one with. npm's 0.2.0 does the same. The same call also fails whole when one path is a folder: an untracked link to a folder, or a nested git checkout, hid every changed file in any project. And git quotes accented names (`"caf\303\251.ts"`), which matched no file.

Now `hashFiles` in `src/cli/git.ts` calls git at the top of the repo with full paths and leaves out anything that isn't a file, and every git call sets `core.quotePath=false`. Works with git versions that do and don't resolve those paths from the subfolder, since both agree at the top. New flow cli/subfolder (app in `apps/web`, a link to a folder beside it, and `été.js`), and a unit test for each case. An old map from before this fix has no ids for those files, so the first run after upgrading counts them as changed.

Left: nothing known. File names with quotes, backslashes or tabs are still quoted by git and not matched.
