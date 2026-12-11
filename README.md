# Token Launch Radar

Deterministic token launch radar. Reads token data from `/input` (or `MAKEFUN_INPUT_DIR`), scores each token on market cap, 24h volume, liquidity, holder count, holder concentration and raise size, then writes a ranked report to `/output/radar-report.json`.

Run: `node /bot/main.ts`

No network access, no third-party dependencies. Same input produces byte-identical output.
