# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol is scored from the sealed snapshot:

- `tvl_ratio = tvl_usd / floor_usd`
- `momentum = min(tvl_24h_usd / max(tvl_usd, 1), 4)`
- `activity = min(volume_24h_usd / max(tvl_usd, 1), 4)`
- `staking = min(staking_apr / 100, 1)`
- `implied = tvl_ratio * (1 + 0.35*momentum + 0.25*activity + 0.2*staking)`
- `score = implied + momentum + activity + staking`

Protocols are ranked by score, ties broken by slug. The dashboard is a static
page with no framework and no network access.
