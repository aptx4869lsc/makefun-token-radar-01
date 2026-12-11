# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

Each pre-token protocol is scored by implied value: if the protocol's record
stays as it is, a token issued today would carry the FDV the snapshot already
records, or 1.4x TVL when no FDV is set. The board ranks by that implied value
and gives every protocol a farm plan keyed to its size.
