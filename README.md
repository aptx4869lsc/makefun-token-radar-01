# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl * category_multiple * momentum * freshness * breadth`, capped at `3 * tvl`.
Every factor is printed on the dashboard so a reader can audit the number.
