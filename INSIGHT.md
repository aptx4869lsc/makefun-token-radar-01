# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. If a row's implied value sits at exactly 3x TVL, the cap is doing the work, not the model.
2. If momentum is above 1.45, the protocol gained more than 50% in seven days and the clamp is holding.
3. If two protocols share a rank, their implied values are equal and the tie is broken by slug.
