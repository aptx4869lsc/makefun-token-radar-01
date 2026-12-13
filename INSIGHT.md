# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking rows sit near the cap: the model says the option is worth three times the TVL, no more.
2. A Gaming protocol with falling TVL drops fast: the 0.75 multiple and negative momentum compound.
3. A fresh Dex on three chains gets every bonus: 1.55 x 1.15 x 1.06 is the top of the range.
