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
Category multiples: Restaking 1.7, Perp 1.6, Dexes 1.5, Liquid Staking 1.35, Lending 1.2,
Bridge 1.0, Gaming 0.75. Momentum lifts `change_7d` by 0.9x. Freshness rewards listings inside
90 days with 1.15x. Chain spread is 1.05 at two chains and 1.1 at three or more.

## Layout

- `main.ts` — entry point.
- `lib/model.ts` — the pricing model and the gate's shape check.
- `dashboard/` — static page, no framework, no network.
- `vendor/makefun-board.ts` — the vendored dossier library.
