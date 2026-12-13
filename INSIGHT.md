# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. A Restaking row with a small TVL is capped at 3x TVL; the multiple never lifts it past that.
2. A Gaming row's 0.75 multiple means it needs a TVL three times a Dexes row to rank level.
3. A protocol listed 400 days ago gets 1.0 freshness, so only momentum and spread can move it.
