# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Each pre-token protocol is scored on TVL (log-scaled, 25 pts max),
30-day growth (capped, 25 pts), activity (20 pts), and age (15 pts).
The implied value is TVL adjusted by the score. Farm plans are assigned
by TVL, growth, and activity thresholds.
