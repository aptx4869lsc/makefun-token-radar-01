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

- Dexes 1.6x, Perp 1.5x, Restaking 1.7x, Lending 1.2x, Liquid Staking 1.35x, Bridge 1.0x, Gaming 0.75x
- momentum = 1 + 0.9 * change_7d
- freshness = 1.15x for protocols listed within 90 days
- chain spread = 1.05x for two chains, 1.1x for three or more
