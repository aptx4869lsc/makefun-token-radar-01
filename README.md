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

- Category multiple: Restaking 1.7, Perp 1.6, Dexes 1.5, Liquid Staking 1.35, Lending 1.2, Bridge 1.0, Gaming 0.75.
- Momentum: `1 + 0.9 * change_7d`.
- Freshness: listed within 90 days 1.15x, within 365 days 1.05x.
- Chain spread: 2 chains 1.02x, 3 chains 1.05x, 5+ chains 1.08x.

Every row carries six farm steps sized for its category.
