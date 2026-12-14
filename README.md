# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

`implied = tvl * category multiple * momentum * freshness * chain spread`, capped at `3 * tvl`.

- category multiple: Dexes 1.55, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75
- momentum: `1 + 0.9 * change_7d`
- freshness: 1.15 if listed within 90 days of `as_of`, else 1.0
- chain spread: `1 + 0.05 * (chains - 1)`
- cap: `min(implied, 3 * tvl)`

## Output

- `board.json` — ranked rows, one per watchlist protocol
- `data.js` — `window.RADAR = { rows, model }` for the dashboard
- `dossier.json` — built by `vendor/makefun-board.ts`
- `dashboard/` — static page, no framework, no network
