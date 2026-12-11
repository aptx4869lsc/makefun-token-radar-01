# vendor

`makefun-board.ts` is the vendored board renderer: it turns the scored token
list into a stable board object with rankings and summary stats, and exposes
`buildDossier()` so main.ts can write /output/dossier.json. Kept
self-contained so the entry has no third-party dependencies.
