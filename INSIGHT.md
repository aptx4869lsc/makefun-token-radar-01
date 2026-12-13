# What this board says

Every row is a pre-token protocol on the watchlist, priced by one transparent formula:
`implied = tvl x category multiple x momentum x freshness x chain spread`, capped at `3 x tvl`.

- The cap binds hardest where TVL is small and the category multiple is high (Restaking, Dexes).
- Momentum is the only term that can move a protocol two ranks in a week.
- Freshness rewards protocols listed inside the last 90 days with 1.15x.
- Chain spread is a small bonus for multi-chain deployments.

## Three calls a reader can check

1. A lending protocol with $100M TVL and flat momentum lands near $120M implied.
2. A restaking protocol with $20M TVL and +30% momentum hits the 3x cap.
3. A gaming protocol with falling TVL is priced below its TVL, not above it.
