# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol gets an implied value from TVL, 30-day fees, emissions
and 24h change, plus a momentum score and a concrete farm plan. The board is
ranked by implied value. The dashboard is a static page: no framework, no
network.
