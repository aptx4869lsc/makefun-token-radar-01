# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## Model

Implied value = TVL x category multiple x momentum x freshness x chain spread,
capped at 3x market cap when a market cap is known. Every multiple is printed in
the dossier, so a reader can check any row by hand.
