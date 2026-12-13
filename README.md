# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category_multiple x momentum x freshness x chain_spread`, capped
at `3 x tvl`. Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending
1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75. Momentum is `1 + 0.9 *
change_7d`. Freshness is 1.15 for protocols listed inside 90 days. Chain spread
is 1.0 to 1.08 by chain count.

## Layout

- `main.ts` — entry point, value model, board gate, dossier writer.
- `dashboard/` — static page, no framework, no network.
- `vendor/makefun-board.ts` — the vendored make.fun dossier library.
