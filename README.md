# Token Radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol is scored from its own snapshot record:

- `implied_value_usd` = `log10(tvl + 1) * 4200 + log10(fees + 1) * 900`, rounded to cents.
- `confidence` = `0.35 + log10(tvl + 1) * 0.08 + log10(fees + 1) * 0.05`, capped at 0.95.
- `farm_plan` is chosen from the protocol's fee flow: farm the fee-earning LP when fees exist, otherwise watch the gauge until the first fee tick.

Rows are sorted by implied value, then slug. The board is the entry's own claim about what a token would be worth if the record stayed as it is; it does not predict whether or when a token is issued.
