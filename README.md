# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35,
Bridge 1.0, Gaming 0.75, Yield 1.1, Index 1.25, SocialFi 0.9, Launchpad 1.05, Oracle 1.15.

Momentum is `1 + 0.9 * change_7d`. Freshness rewards listings inside 90 days with 1.15x.
Chain spread gives a small bonus for multi-chain deployments.
