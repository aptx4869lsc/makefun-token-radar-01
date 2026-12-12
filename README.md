# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

Implied value = TVL x category multiple x momentum x listing age x chain spread,
capped by known market cap. The board's implied value is this entry's own claim,
not make.fun's. Farm plans are per-row advice, not investment advice.
