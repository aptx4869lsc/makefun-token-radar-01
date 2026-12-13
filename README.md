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
at `3 x tvl`. Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending
1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75, Yield 1.1, Other 1.0.
Momentum is `1 + 0.9 * change_7d` clamped to +/-1. Freshness is 1.15 inside
90 days, 1.05 inside a year. Chain spread is 1.12 at 5+ chains, 1.06 at 3+,
1.03 at 2.
