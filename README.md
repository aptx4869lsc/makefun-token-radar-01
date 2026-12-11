# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Implied value per protocol is `0.6 * TVL + 0.4 * FDV`, divided by chain count,
ranked against the snapshot's `floor_usd`. The board's implied value is this
entry's own claim, not make.fun's.
