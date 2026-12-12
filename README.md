# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` and `screenshots/` to `/output`.

## Model

Implied value = TVL x category multiplier x momentum x freshness x chain
diversity x fee quality, capped at 3x TVL. Every multiplier is bounded and
reproducible from the snapshot alone.
