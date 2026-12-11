# Rebrand the website and README as BuiltWright

_2026-12-10 23:46 UTC on `claude/landing-page`_

The website and README now lead with what BuiltWright is after the rename: the product's spec, work log and browser tests, kept in the repo so any agent can carry on, with every change proven.

- **Logo:** stacked bricks topped with a check, for "built, then proven". It replaces the folded-page check from the Proofwright days.
- **Website:** the headline stays "Browser tests for AI-written code." Below it, a fuller example (a six-flow tree, `PRODUCT.md` and the work log), four short cards on what it adds, and a three-step "Get started" with the prompt to give your agent and the loop every agent follows. The `site` flow checks the headline and the "Get started" section.
- **README:** a short pitch, a table of what it adds, a three-step quick start, and a "For agents" section with the loop and a snippet for global agent instructions. The reference sections below are unchanged.

**Decided against:** a separate "how an agent works" section, which repeated the quick start, and a new headline, which Bryce liked less than the old one. Also a one-line `npx builtwright init` install. `init` can install the package itself, but two explicit commands are easier to trust and to debug.

**Left:** the site links to npm, which works once `builtwright` is published.
