# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking protocols carry the highest multiple because the security margin is real, but the
   cap keeps a small TVL from printing a fantasy number.
2. A protocol with negative 7-day change loses momentum fast; the model does not average it away.
3. A protocol listed last week gets the freshness bonus, but only until the 30-day window closes.
