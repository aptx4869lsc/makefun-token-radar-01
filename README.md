# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category multiple x momentum x freshness x chain spread`, capped
at `3 x mcap`. Category multiples: Dexes 1.5, Perps 1.6, Restaking 1.7, Lending
1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75. Momentum is `1 + 0.9 *
change_7d`. Freshness is 1.15 inside 90 days, 1.05 inside 365. Chain spread is
1.12 at 5+ chains, 1.08 at 3+, 1.04 at 2+.

Deterministic: no clock, no randomness, stable sort.
