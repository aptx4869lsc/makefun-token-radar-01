# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking rows are capped at 3x TVL more often than Lending rows; if a Restaking row is not capped, its momentum must be above 1.76.
2. A Gaming row with negative 7d momentum is worth less than its TVL; the board shows it.
3. A protocol listed 400 days ago gets no freshness bonus; its implied value is TVL times the rest of the product.
