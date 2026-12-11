# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol is scored from its own record: TVL against the snapshot floor,
TVL/FDV, and implied value = TVL x 1e6 if the record stayed as it is. The board is sorted by
score, then implied value, then address. The dashboard is static and reads `data.js`.
