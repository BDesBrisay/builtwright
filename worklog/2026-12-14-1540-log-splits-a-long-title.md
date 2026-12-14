# log splits a long title into a title and its note

_2026-12-14 15:40 UTC on `studio`_

The studio brief says to run `npx builtwright log "<what you did>"`, so agents (this one too) pass a whole paragraph: it became the heading, the file name was cut off mid-word, and the entry still had its TODO, so `check` failed until it was rewritten by hand. With no `--note`, the first sentence is now the title and the rest is the note. A sentence ends at `.`, `!` or `?` followed by a space and a capital or a quote, so "v1.2" and "e.g. from" stay in the title. One-line titles work as before. New check in cli/handoff; it failed before this change (prove).
