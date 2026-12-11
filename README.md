# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Each pre-token protocol is scored on TVL, 24h volume, fee bps, age, and an
implied-value estimate (annualized fees + 7x volume, age-boosted). The board
is ranked by composite score. Every row carries a concrete farm plan.
