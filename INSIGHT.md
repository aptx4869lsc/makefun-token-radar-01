# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. A Restaking protocol with $50M TVL and flat momentum lands near $85M implied.
2. A Gaming protocol with $10M TVL and negative momentum lands under $8M implied.
3. A protocol listed 200 days ago gets no freshness bonus, so its rank is pure TVL and momentum.
