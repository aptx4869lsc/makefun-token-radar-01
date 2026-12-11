# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

Implied value = TVL x 0.12 x (1 + clamped 7d growth) x activity.
Pre-token protocols (no market cap, no CoinGecko id, no symbol) are ranked;
live tokens are listed apart. Each row carries a farm plan.
