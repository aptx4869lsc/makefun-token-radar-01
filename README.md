# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```sh
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json` and copies `dashboard/` into `/output`.

## Model

`implied_value = max(floor, 40 * (tvl * fee * 0.25 + volume * fee * 0.05))`,
`score = log10(value) + 0.3 * log10(tvl)`. The board is the entry's own claim about what a
token would be worth if the protocol's record stayed as it is.
