# Build the best token launch radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Implied value = TVL x (1 + fee_bps/10000) x (1 + emissions/1e6) x (1 + holders/1e5)
x (1 + age_days/3650), discounted by category risk. Rows are sorted by implied value.
Each row carries a farm plan: what to do before or after a token is issued.

## Dashboard

A static page: `dashboard/index.html` + `app.css` + `app.js` read `data.js`.
No framework, no network.
