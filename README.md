# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Every pre-token protocol in the snapshot is scored by
`implied_value = TVL * (1 + fee_bps / 10000) * (1 - min(0.9, emissions / 100))`,
then ranked descending. Each row carries a farm plan written from the same
numbers, so the board and the plan never disagree.
