# Token Radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol is scored from TVL, 30-day TVL growth, users, 30-day fees and age.
Implied value is a weighted blend of TVL, FDV and fees. The board is sorted by score.
