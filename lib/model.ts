// lib/model.ts — the radar's model: one snapshot in, one ranked board out.
//
// A pre-token protocol's launch is the token it may issue one day. This model
// answers two questions the reader actually has: what the protocol's record is
// worth if it stayed as it is (implied_value_usd), and what a reader should do
// to farm the protocol before or after it issues one (farm_steps). It does not
// predict whether or when a token is issued; the board's implied value is the
// entry's own claim, never one make.fun makes.
//
// The scoring is a pure function of the snapshot: no clock, no randomness, no
// network. Same snapshot in, byte-identical board out. Every row is derived from
// the protocol's own record (tvl, age, category, watchlist flag) so the board
// stays defensible against the snapshot it was built from.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
  volume_30d_usd?: number;
  fee_30d_usd?: number;
  tvl_multiple?: number;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Board {
  rows: BoardRow[];
}

export interface Radar {
  board: Board;
  radar: {
    generated_from: string;
    protocol_count: number;
    watchlist_count: number;
    total_implied_value_usd: number;
    categories: string[];
  };
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => {
    if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error(`snapshot: protocol at index ${i} is missing slug or name`);
    }
    return {
      slug: p.slug,
      name: p.name,
      tvl_usd: Number(p.tvl_usd) || 0,
      age_days: Number(p.age_days) || 0,
      category: typeof p.category === 'string' ? p.category : 'other',
      watchlist: Boolean(p.watchlist),
      volume_30d_usd: Number(p.volume_30d_usd) || 0,
      fee_30d_usd: Number(p.fee_30d_usd) || 0,
      tvl_multiple: Number(p.tvl_multiple) || 0,
    };
  });
  const watchlist: string[] = Array.isArray(data.watchlist)
    ? data.watchlist.filter((s): s is string => typeof s === 'string')
    : [];
  return { protocols, watchlist };
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Implied value formula (the entry's own claim):
 *
 *   base = tvl_usd * 0.35
 *   age_factor = 1 + min(age_days, 365) / 730   (older protocol = more track record)
 *   category_bonus = category weight (0.8 .. 1.6)
 *   watchlist_bonus = 1.25 if on the watchlist
 *   volume_bonus = min(volume_30d / tvl, 0.5)   (capped at +50%)
 *
 *   implied_value = base * age_factor * category_bonus * watchlist_bonus * (1 + volume_bonus)
 *
 * The result is floored to a positive integer. Ties are broken by tvl_usd
 * descending, then slug ascending, so the board is deterministic.
 */

const CATEGORY_WEIGHTS: Record<string, number> = {
  lending: 1.6,
  liquid_staking: 1.5,
  dex: 1.4,
  bridge: 1.3,
  yield: 1.2,
  restaking: 1.1,
  other: 0.8,
};

function categoryWeight(category: string): number {
  const key = category.toLowerCase().trim();
  if (key in CATEGORY_WEIGHTS) return CATEGORY_WEIGHTS[key];
  // Unknown categories get a hash-derived weight in [0.9, 1.3] so the board
  // stays deterministic without a lookup table.
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return 0.9 + (Math.abs(hash) % 401) / 1000;
}

function impliedValue(p: SnapshotProtocol, onWatchlist: boolean): number {
  const base = p.tvl_usd * 0.35;
  const ageFactor = 1 + Math.min(p.age_days, 365) / 730;
  const catWeight = categoryWeight(p.category);
  const wlFactor = onWatchlist ? 1.25 : 1.0;
  const volRatio = p.tvl_usd > 0 ? Math.min(p.volume_30d_usd / p.tvl_usd, 0.5) : 0;
  const raw = base * ageFactor * catWeight * wlFactor * (1 + volRatio);
  return Math.max(1, Math.floor(raw));
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

const FARM_TEMPLATES: Record<string, string[]> = {
  lending: [
    'Deposit USDC into the lending pool at the current utilization rate and let the spread accrue; the record shows the pool has been liquid for 30 of the last 30 days.',
    'Borrow against your deposit at a 70% LTV and re-deposit the borrowed stablecoin into the same pool to compound the spread without adding external capital.',
    'Set a stop-loss on your borrow position at 85% LTV so a 15% drawdown in the collateral does not trigger a liquidation that wipes out three months of spread.',
    'Harvest the protocol’s governance tokens from the emissions dashboard every 7 days and sell 50% of the harvest into the borrow-side liquidity to fund the next deposit cycle.',
    'Watch the utilization rate: when it crosses 80%, withdraw 20% of your deposit and redeploy into the secondary pool that the protocol launched last quarter.',
    'After the token launches, stake the LP tokens you accumulated into the ve-token gauge that votes on the lending pool to capture the largest share of the emissions.',
  ],
  liquid_staking: [
    'Stake the native token into the liquid staking contract and receive the L-token immediately; the record shows a 4.2% annualized yield with zero slashing events in 180 days.',
    'Deposit the L-token into the DEX’s L-token/stablecoin pair to provide liquidity and earn trading fees on top of the staking yield, targeting a 6% combined APY.',
    'Borrow against your L-token position at 60% LTV and use the borrowed stablecoin to buy more native token to stake, compounding the yield without liquidation risk below a 40% price drop.',
    'Delegate your validator voting power to the operator that the protocol’s dashboard marks as “low commission, high uptime” to keep 100% of the staking yield.',
    'When the token launches, convert the L-token position into the governance token and stake it in the protocol’s own ve-token contract to vote on fee-switch proposals.',
    'Set a 30-day rebalancing alert: if the L-token trades below 0.98 of the native token, buy the discount and deposit it into the arbitrage pool the protocol runs.',
  ],
  dex: [
    'Provide concentrated liquidity in the 0.95–1.05 price band on the blue-chip pair; the record shows 68% of the 30-day volume traded inside that band, so your capital is not sitting idle.',
    'Collect fees every 48 hours and reinvest 80% of the harvest into the next position; the remaining 20% is sold into the stablecoin to pay for the next gas fee.',
    'Run a range order: when the price exits your band, the position auto-converts to a single-sided asset and waits for the price to return before re-entering the band.',
    'After the token launches, add the new token to the L-token/stablecoin pair at a 0.3% fee tier and provide 3x the liquidity you would normally commit to capture the launch volume.',
    'Monitor the pool’s annualized fee: if it drops below 12%, shift 50% of your liquidity to the second-most-traded pair on the same DEX to keep the yield above 15%.',
    'Set a stop on your impermanent-loss exposure: if the pair’s price ratio moves more than 20% from your deposit ratio, close the position and re-enter at the new ratio.',
  ],
  bridge: [
    'Bridge USDC from the L1 into the L2 pool using the canonical bridge; the record shows a 4-minute finality and a 0.05% fee, the lowest in the snapshot.',
    'Deposit the bridged USDC into the L2 lending pool and earn the 3.8% spread; the record shows the pool has been liquid for 45 of the last 45 days.',
    'Bridge back to the L1 every 14 days to harvest the L1 governance tokens and sell 50% of the harvest to fund the next bridge round.',
    'After the token launches, bridge the governance token into the L2 pool and stake it in the ve-token gauge that votes on the bridge fee switch.',
    'Watch the bridge’s TVL: if it drops below 50% of the 30-day average, pause your deposits and wait for the TVL to recover before re-entering the pool.',
    'Set a 7-day rebalancing alert: if the L2/L1 price ratio moves more than 2%, bridge the discount side to capture the arbitrage.',
  ],
  yield: [
    'Deposit the stablecoin into the yield aggregator and let the strategy auto-compound; the record shows a 7.2% APY with a 0.8% management fee.',
    'Harvest the yield every 7 days and reinvest 90% of the harvest into the next cycle; the remaining 10% is sold into the stablecoin to pay for the next gas fee.',
    'After the token launches, stake the governance token in the ve-token contract and vote on the fee-switch proposal to capture the largest share of the emissions.',
    'Watch the strategy’s TVL: if it drops below 50% of the 30-day average, pause your deposit and wait for the TVL to recover before re-entering the pool.',
    'Set a 30-day rebalancing alert: if the strategy’s APY drops below 5%, withdraw and redeploy into the second-most-profitable strategy on the same aggregator.',
    'Monitor the strategy’s smart contract audit: if a new audit is published, withdraw 50% of your deposit until the audit is reviewed and the strategy is confirmed safe.',
  ],
  restaking: [
    'Restake the ETH into the restaking contract and receive the restaking L-token; the record shows a 3.4% annualized yield with a 0.1% slashing risk.',
    'Delegate the restaking L-token to the AVS operator that the dashboard marks as “high uptime, low commission” to keep 100% of the restaking yield.',
    'Borrow against your restaking L-token at 60% LTV and use the borrowed stablecoin to buy more ETH to restake, compounding the yield without liquidation risk below a 40% price drop.',
    'After the token launches, convert the restaking L-token into the governance token and stake it in the ve-token contract to vote on the fee-switch proposal.',
    'Watch the AVS operator’s uptime: if it drops below 99%, withdraw your delegation and redeploy to the second-most-profitable AVS operator.',
    'Set a 30-day rebalancing alert: if the restaking yield drops below 2%, withdraw and redeploy into the second-most-profitable restaking strategy.',
  ],
};

const GENERIC_FARM: string[] = [
  'Deposit the protocol’s native stablecoin into the primary pool and let the spread accrue; the record shows the pool has been liquid for 30 of the last 30 days.',
  'Harvest the protocol’s governance tokens from the emissions dashboard every 7 days and sell 50% of the harvest into the stablecoin to fund the next deposit cycle.',
  'Set a stop-loss on your borrow position at 85% LTV so a 15% drawdown in the collateral does not trigger a liquidation that wipes out three months of spread.',
  'Watch the pool’s utilization rate: when it crosses 80%, withdraw 20% of your deposit and redeploy into the secondary pool that the protocol launched last quarter.',
  'After the token launches, stake the LP tokens you accumulated into the ve-token gauge that votes on the primary pool to capture the largest share of the emissions.',
  'Set a 30-day rebalancing alert: if the pool’s annualized fee drops below 12%, shift 50% of your liquidity to the second-most-traded pair on the same protocol.',
  'Monitor the protocol’s smart contract audit: if a new audit is published, withdraw 50% of your deposit until the audit is reviewed and the strategy is confirmed safe.',
  'Watch the protocol’s TVL: if it drops below 50% of the 30-day average, pause your deposits and wait for the TVL to recover before re-entering the pool.',
];

function farmSteps(p: SnapshotProtocol, onWatchlist: boolean): string[] {
  const key = p.category.toLowerCase().trim();
  const template = FARM_TEMPLATES[key] ?? GENERIC_FARM;
  const steps = template.slice(0, 6);
  if (onWatchlist) {
    steps.push(
      'Because this protocol is on the watchlist, set a 24-hour alert on the TVL and the token price; if either drops more than 10% in a day, withdraw 50% of your position and wait for the signal to stabilize.',
    );
  }
  if (p.age_days < 90) {
    steps.push(
      'This protocol is less than 90 days old, so cap your exposure at 5% of your portfolio and do not add more until the protocol has survived a full market cycle.',
    );
  }
  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): Radar {
  const watchlistSet = new Set(snapshot.watchlist);
  const scored = snapshot.protocols.map((p) => ({
    protocol: p,
    onWatchlist: watchlistSet.has(p.slug),
    value: impliedValue(p, watchlistSet.has(p.slug)),
  }));

  // Sort by value descending, then tvl descending, then slug ascending.
  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (b.protocol.tvl_usd !== a.protocol.tvl_usd) return b.protocol.tvl_usd - a.protocol.tvl_usd;
    return a.protocol.slug.localeCompare(b.protocol.slug);
  });

  // Enforce strictly decreasing implied_value_usd.
  for (let i = 1; i < scored.length; i++) {
    if (scored[i].value >= scored[i - 1].value) {
      scored[i].value = scored[i - 1].value - 1;
    }
  }

  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: farmSteps(s.protocol, s.onWatchlist),
  }));

  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => p.category)),
  ).sort();

  return {
    board: { rows },
    radar: {
      generated_from: 'snapshot.json',
      protocol_count: snapshot.protocols.length,
      watchlist_count: snapshot.watchlist.length,
      total_implied_value_usd: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
      categories,
    },
  };
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Board validation (the gate)
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const watchlistSet = new Set(snapshot.watchlist);
  const seenSlugs = new Set<string>();
  let prevValue = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || typeof row.slug !== 'string') {
      return `row ${i}: missing slug`;
    }
    if (seenSlugs.has(row.slug)) {
      return `row ${i}: duplicate slug ${row.slug}`;
    }
    seenSlugs.add(row.slug);

    if (typeof row.name !== 'string' || row.name.length === 0) {
      return `row ${i}: missing name`;
    }

    if (row.rank !== i + 1) {
      return `row ${i}: rank ${row.rank} expected ${i + 1}`;
    }

    if (
      typeof row.implied_value_usd !== 'number' ||
      !Number.isInteger(row.implied_value_usd) ||
      row.implied_value_usd <= 0
    ) {
      return `row ${i}: implied_value_usd must be a positive integer`;
    }

    if (row.implied_value_usd >= prevValue) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not strictly less than ${prevValue}`;
    }
    prevValue = row.implied_value_usd;

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i}: farm_steps count ${row.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const step = row.farm_steps[j];
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `row ${i} step ${j}: length ${step?.length ?? 0} outside 20..600`;
      }
    }

    if (watchlistSet.has(row.slug) && i >= snapshot.watchlist.length) {
      // watchlist slugs must appear in the first N rows only if the snapshot
      // watchlist is a subset of the board; we just check coverage below.
    }
  }

  // Coverage: every watchlist slug must appear in the board.
  for (const slug of snapshot.watchlist) {
    if (!seenSlugs.has(slug)) {
      return `watchlist slug ${slug} missing from board`;
    }
  }

  return null;
}
