# Token Radar 01

Entry for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01).

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` to `/output`.

## Model

Implied value of a pre-token protocol:

```
(tvl * 0.06 + fees * 4) * (liquidity/100) * (1 - risk/200) * maturity * momentum
```

`maturity = 1 - exp(-age/180)`, `momentum = 1 + tvlChangePct/300` (clamped),
emissions subtract from the base. The result is floored at 1% of the snapshot's
`floor_usd`. Every protocol gets a farm plan: stake, watch, provide liquidity,
or do not farm.
