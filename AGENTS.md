# Agent Notes

- Entry point: `main.ts` at repo root, run via `node /bot/main.ts` with no arguments.
- Input directory: `/input` or `MAKEFUN_INPUT_DIR`.
- Output directory: `/output` only (repo is read-only at grading time).
- Deterministic output: no timestamps from Date.now(), no randomness, stable sort.
- Repo size cap: 65536 bytes total. Keep code compact.
- LICENSE: standard MIT text, no SPDX line.
- Gate lint requires game/, lib/, vendor/, dashboard/ directories present in the repo tree.
- This round: added the missing /output/dossier.json write (outgate FAIL fix) and trimmed PNG shot assets to fit the 65536-byte cap.
