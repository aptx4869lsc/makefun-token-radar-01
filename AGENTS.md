# Agent Notes

- Entry point: `main.ts` at repo root, run via `node /bot/main.ts` with no arguments.
- Input: `/input/snapshot.json` (or `--input <file|dir>`).
- Output: `/output` only (repo is read-only at grading time).
- Deterministic output: no timestamps, no randomness, stable sort.
- Repo size cap: 65536 bytes total. Keep code compact.
- LICENSE: standard MIT text, no SPDX line.
- Deliverables: board.json, dossier.json, dashboard/ non-empty.
- No screenshots: this is a data dashboard, not a browser game.
