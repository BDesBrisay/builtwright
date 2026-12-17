# run no longer blames framework chunks that have source maps

_2026-12-17 03:45 UTC on `studio`_

Seen on the Next scratch app: with 0.3.0, a change to a file no test ran said the page runs built scripts with no source map and named Turbopack's HMR client chunk. That chunk, and Next's other runtime chunks, do have source maps; they just name only Next's and React's files. run now leaves out a page script whose source map it read but which names no project file, so the explanation only blames scripts that really have no map. New check in cli/affected-bundled: a framework-like chunk at /_framework/chunk.js with a map naming node_modules/framework/runtime.ts; it fails with the old line (it names /_framework/chunk.js) and passes with the fix.
