# Token Radar

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Every pre-token protocol in the snapshot is scored on a log scale:

- TVL 18%, volume 10%, fees 14%, APR 6%, age 4%, minus emissions 8%.

Implied value is `(0.12·TVL + 0.05·volume + 8·fees + 0.01·APR)` in millions —
the entry's own claim, not a make.fun forecast.

State is `farm` above 60, `watch` above 30, else `skip`.
