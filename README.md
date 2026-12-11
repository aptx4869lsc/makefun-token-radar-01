# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Every pre-token protocol in the snapshot is scored from its own figures:

- base = TVL x 0.08
- growth = clamp(change_7d, -60, 120) percent
- implied = base x (1 + growth/100) + liquidity x 0.02 + age_days x 0.05
  + holders x 0.01 + txns_30d x 0.005, x1.15 if watchlisted
- implied FDV = implied + fdv_if_token x 0.1

The board is sorted by implied value, ranks assigned 1..N. Live-token
protocols are kept apart as the market's own values.
