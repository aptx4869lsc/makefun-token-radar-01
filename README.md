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

Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2,
Liquid Staking 1.35, Bridge 1.0, Gaming 0.75. Momentum is `1 + 0.9 * change_7d`.
Freshness is 1.15 for protocols listed inside the last 90 days. Chain spread is
1.05 for two chains and 1.1 for three or more.
