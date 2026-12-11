# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Implied value = TVL * 0.12 + fees * 8 + (TVL / emissions) * 0.05, aged by protocol age.
Momentum = fee ratio + 24h change. Farm plans are per-protocol action lines.
