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

- Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75.
- Momentum = 1 + 0.9 * change_7d, clamped to [-0.9, 2.0].
- Freshness: listed within 90 days 1.15x, within a year 1.05x.
- Chain spread: 2 chains 1.03x, 3 chains 1.06x, 4+ 1.1x.

Every board row carries the slug, the model inputs and a six-step farm plan.
