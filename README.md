# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category x momentum x freshness x spread`, capped at `3 x tvl`.

- Category multiple: Perp/Dexes 1.55, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming/Launchpad 0.75.
- Momentum: `1 + 0.9 * change_7d`.
- Freshness: 1.15x when listed inside the last 90 days.
- Spread: 1.05x for two chains, 1.1x for three, 1.15x for more.
