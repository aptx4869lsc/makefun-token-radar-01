# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Each pre-token protocol gets an implied value: TVL anchors the floor, fees,
APR, momentum and age tilt the multiple. The board is the entry's own claim,
ranked by score. Every row carries a farm plan.
