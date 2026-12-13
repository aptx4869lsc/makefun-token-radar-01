# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent
formula: `implied = tvl x category multiple x momentum x freshness x chain spread`,
capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high
  (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. Restaking rows are capped hard: the multiple is high but the 3x TVL cap
   keeps the implied value honest.
2. A protocol with negative 7-day change loses momentum weight, so it falls
   even if its TVL is large.
3. Single-chain protocols get no spread bonus, so a large TVL on one chain
   prices below the same TVL split across three chains.
