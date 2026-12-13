# Token Radar 01

Entry for the make.fun bounty token-radar-01.

## Run

```
node main.ts
```

Reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
`/output/dossier.json`, and copies `dashboard/` into `/output/dashboard/`.

## The model

`implied = tvl x category multiple x momentum x freshness x chain spread`, capped
at `3 x tvl`. The category multiple is the only place where judgement enters:
a perp dex prints fees every second, a bridge moves other people's money, a
game treasury is a cost center. Momentum is the only term that can move a
protocol two ranks in a week. Freshness rewards a listing inside the last 90
days. Chain spread is a small bonus for multi-chain deployments.

Every row carries a farm plan: concrete actions, the evidence to collect, the
exit condition and the bookkeeping.
