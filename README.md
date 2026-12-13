# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## The model

`implied = tvl × category multiple × momentum × freshness × chain spread`, capped at `3 × tvl`.

- Category multiple: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75.
- Momentum: `1 + 0.9 × clamp(change_7d, −1, 1)`.
- Freshness: 1.15 within 90 days of `listed_at`, 1.05 within a year.
- Chain spread: 1.12 at 5+ chains, 1.08 at 3–4, 1.04 at 2.

Every row carries a six-step farm plan written for its own category.
