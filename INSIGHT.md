# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking rows are capped hardest: a 1.7x multiple on a thin TVL still cannot clear 3x TVL.
2. A protocol with negative 7-day momentum loses rank even with a high category multiple.
3. A fresh listing (under 90 days) gains 15 percent before momentum is even applied.
