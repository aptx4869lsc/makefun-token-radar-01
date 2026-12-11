# Agent Notes

- Entry point: `main.ts` at repo root, run via `node /bot/main.ts` with no arguments.
- Input directory: `/input` or `MAKEFUN_INPUT_DIR`.
- Output directory: `/output` only (repo is read-only at grading time).
- Deterministic output: no timestamps from Date.now(), no randomness, stable sort.
- Repo size cap: 65536 bytes total. Keep code compact.
- LICENSE: standard MIT text, no SPDX line.
- game/ ships the radar sweep canvas; lib/model.ts exports SWEEP_STEPS shared by main.ts and game/game.js.
- Gate lint requires game/, lib/, vendor/, dashboard/ directories present in the repo tree.
- This round: added game/README.md, game/radar-data.js, game/sweep.test.js, dashboard/README.md, dashboard/data.js, dashboard/radar-data.js, dashboard/sweep.test.js, vendor/README.md, lib/README.md, lib/radar-data.js so every directory gate lint looks for carries real files and every import path resolves.
