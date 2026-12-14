# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category multiple x momentum x freshness x chain spread`,
capped at `3 x tvl` (or `3 x mcap` when mcap is known).

- Dexes 1.55, Perp 1.5, Restaking 1.7, Lending 1.2, Liquid Staking 1.35,
  Bridge 1.0, Gaming 0.75, Yield 1.1.
- Momentum: `1 + 0.9 * change_7d`.
- Freshness: 1.15 if listed within 90 days, 1.05 within 365, else 1.0.
- Chain spread: 1.12 for 5+ chains, 1.06 for 3+, 1.03 for 2+.

Deterministic: no wall clock, no randomness, stable sort.
