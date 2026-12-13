# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking protocols carry the highest multiple (1.7) because their fee streams are the most token-like.
2. Gaming protocols carry 0.75 because their TVL is often incentive-driven, not organic.
3. The 3x cap stops a small TVL protocol from printing an absurd implied value on momentum alone.
