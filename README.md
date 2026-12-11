# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output`.

## Model

Implied value follows only from the snapshot's own figures:

- `base = tvl_usd x 0.08`
- `growth = clamp(change_7d, -60, 120)`
- `score = base x (1 + growth/100) x (1 + 0.6 x activity)`

A protocol is pre-token when its index entry records no token. Live-token
protocols are kept apart and shown as the market's own values.
