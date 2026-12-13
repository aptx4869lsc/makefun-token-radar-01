# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

Category multiples: Restaking 1.7, Perp 1.6, Dexes 1.5, Liquid Staking 1.35,
Lending 1.2, Bridge 1.0, Gaming 0.75, Other 1.0.

Momentum is `1 + 0.9 * change_7d`. Freshness is 1.15 for protocols listed
inside the last 90 days. Chain spread is 1.03 for two chains and 1.06 for three
or more.
