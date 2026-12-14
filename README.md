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

Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35,
Bridge 1.0, Gaming 0.75, Yield 1.1, Index 1.05, Other 1.0.

Momentum is `1 + 0.9 * change_7d`. Freshness rewards a listing inside the last 90 days with 1.15x.
Chain spread is a small bonus for multi-chain deployments.

Every row carries a six-step farm plan written per category: the action, the evidence to collect,
the exit condition, and the bookkeeping.
