# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

Implied value = TVL x category multiple x momentum x listing-age factor x chain
spread, capped by any known mcap. Every protocol gets a six-step farm plan:
read the row, classify the tier, collect evidence, farm the needed asset only,
exit on TVL or emissions, and log the bookkeeping.
