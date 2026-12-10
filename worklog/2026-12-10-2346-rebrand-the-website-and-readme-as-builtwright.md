# Rebrand the website and README as BuiltWright

_2026-12-10 23:46 UTC on `claude/landing-page`_

The website and README now lead with what BuiltWright is after the rename: the product's spec, work log and browser tests, kept in the repo so any agent can carry on, with every change proven.

- **Logo:** stacked bricks topped with a check, for "built, then proven". It replaces the folded-page check from the Proofwright days.
- **Website:** a new headline ("Every change your agents make, logged and proven."), then what it adds to the repo, the five commands an agent runs, and a three-step quick start with the prompt to give your agent. The `site` flow checks the new headline and the quick start.
- **README:** a short pitch, a table of what it adds, a three-step quick start, and a "For agents" section with the loop and a snippet for global agent instructions. The reference sections below are unchanged.

**Decided against:** a one-line `npx builtwright init` install. `init` can install the package itself, but two explicit commands are easier to trust and to debug.

**Left:** the site links to npm, which works once `builtwright` is published.
