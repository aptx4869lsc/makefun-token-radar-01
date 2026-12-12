# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

`implied_value = max(floor, 40 * (tvl*fee*0.25 + volume*fee*0.05))`;
`score = log10(value) + 0.3*log10(tvl)`.
