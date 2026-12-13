# Affected-only runs see through built bundles with source maps

_2026-12-13 15:29 UTC on `studio`_

Stats showed bryce.city and makehouse running everything on most plain runs: their flows load a built bundle (/assets/index-abc.js) that maps to no project file, so every change to src/ looked like code no test loads. `run` now reads each script's source map (inline, the sourceMappingURL it names, or <bundle>.map for hidden maps) and records the source lines that ran, per source file. Where the map's sourcesContent doesn't match the file on disk, the file counts as wholly used. Vite's dev server modules now get precise lines too (their inline maps match). Bundles with no map are remembered, and the 'no test loads it' reason then says to turn source maps on.

- New flow cli/affected-built: the todo fixture served as a minified rolldown bundle. With a source map, changing the Clear handler runs 2 of 6 tests; without one, it runs all and names the bundle. It failed before this change (prove).
- rolldown is now an explicit dev dependency (it was already installed through vite) for that flow.
- The first-run reason now reads 'no test has recorded what it runs yet (this run records it)', since 7 of the 9 run-everything cases in stats were first runs.

Left: bryce.city and makehouse need `build.sourcemap` turned on in their own Vite configs to benefit; that's their change, not BuiltWright's.
