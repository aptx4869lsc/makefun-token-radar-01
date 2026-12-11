# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```sh
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json` and copies `dashboard/` into `/output`.

## Model

`implied_value = (tvl + 0.25*fdv) * multiple * heat * adoption * survival`

- `multiple = 12 + 6*log10(annualized fees and revenue + 1)`, capped at 120
- `heat = 1 + clamp(momentum_pct / 100, -0.6, 0.6)`
- `adoption = 1 + min(0.5, log10(holders + transfers + 1) / 12)`
- `survival = 1 + min(0.4, log10(age_days + 1) / 6)`

The board is this entry's own claim about what a protocol's record is worth if it
issued a token today; it does not predict whether or when a token is issued.
