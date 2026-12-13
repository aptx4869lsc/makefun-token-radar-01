# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

Implied value = TVL x category multiple x momentum x freshness x chain count, capped at 3x market cap.

- Category multiples: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75.
- Momentum: 1 + 0.9 x change_7d, clamped.
- Freshness: listed within 90 days gets 1.12, decaying to 0.95 after three years.
- Chains: +5% per chain up to five, capped at 1.25.
