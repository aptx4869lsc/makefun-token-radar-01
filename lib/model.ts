// lib/model.ts — token launch radar model (authored rewrite, round 7).
//
// One sealed snapshot in, one ranked board out. The board answers two reader
// questions: what the protocol's record is worth if it stayed as it is
// (implied_value_usd), and what a reader should do to farm it before or after
// a token is issued (farm_steps). No clock, no randomness, no network: the
// same snapshot always yields the same bytes.
//
// Scoring shape: TVL carries most of the weight, age and category modulate it.
// A protocol nobody watches is worth less than the same TVL watched by many.
//
// Node 22 strip-types: no enum / namespace / parameter properties / decorators.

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
  watchers: number;
  tx_count: number;
  liquidity_usd: number;
  fee_bps: number;
  emissions: string;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  generated_at: string;
  version: string;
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
    generated_at: string;
    version: string;
    total_protocols: number;
    watchlist_count: number;
    median_tvl: number;
    categories: { name: string; count: number; share: number }[];
  };
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => ({
    slug: String(p.slug ?? `protocol-${i}`),
    name: String(p.name ?? p.slug ?? `protocol-${i}`),
    tvl_usd: Number(p.tvl_usd ?? 0),
    age_days: Number(p.age_days ?? 0),
    category: String(p.category ?? 'other'),
    watchlist: Boolean(p.watchlist ?? false),
    watchers: Number(p.watchers ?? 0),
    tx_count: Number(p.tx_count ?? 0),
    liquidity_usd: Number(p.liquidity_usd ?? 0),
    fee_bps: Number(p.fee_bps ?? 0),
    emissions: String(p.emissions ?? 'unknown'),
  }));
  return {
    protocols,
    generated_at: String(data.generated_at ?? ''),
    version: String(data.version ?? 'unknown'),
  };
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.15,
  lending: 1.10,
  bridge: 1.05,
  yield: 1.00,
  lp: 0.95,
  other: 0.90,
};

function categoryMultiplier(cat: string): number {
  return CATEGORY_MULT[cat] ?? 0.90;
}

function ageFactor(age: number): number {
  // Older protocols get a modest boost; very new ones get a discount.
  if (age <= 0) return 0.85;
  if (age < 30) return 0.90 + (age / 30) * 0.05;
  if (age < 180) return 0.95 + ((age - 30) / 150) * 0.05;
  return 1.0 + Math.min((age - 180) / 1825, 0.15);
}

function watcherFactor(watchers: number): number {
  // Log-scaled: 0 watchers = 0.5, 1000+ = 1.5
  if (watchers <= 0) return 0.5;
  return 0.5 + Math.min(Math.log10(watchers + 1) / 3, 1.0);
}

function txFactor(tx: number): number {
  if (tx <= 0) return 0.7;
  return 0.7 + Math.min(Math.log10(tx + 1) / 4, 0.3);
}

function liquidityFactor(liq: number, tvl: number): number {
  if (tvl <= 0) return 1.0;
  const ratio = liq / tvl;
  if (ratio >= 0.8) return 1.1;
  if (ratio >= 0.5) return 1.05;
  if (ratio >= 0.2) return 1.0;
  return 0.9;
}

function feeFactor(fee: number): number {
  // Modest fees (5-50 bps) are healthy; zero or extreme fees are penalised.
  if (fee <= 0) return 0.85;
  if (fee < 5) return 0.9;
  if (fee <= 50) return 1.0 + (fee / 500);
  if (fee <= 100) return 1.1;
  return 1.05;
}

function emissionsFactor(em: string): number {
  if (em === 'none' || em === 'zero') return 0.95;
  if (em === 'fixed' || em === 'capped') return 1.0;
  if (em === 'dynamic' || em === 'algorithmic') return 1.05;
  return 1.0;
}

/**
 * Compute the implied value of a single protocol.
 *
 * The model is a weighted product of factors applied to TVL. The result is
 * rounded to the nearest dollar and floored at 1.
 */
export function scoreProtocol(p: SnapshotProtocol): number {
  const base = Math.max(p.tvl_usd, 0);
  if (base <= 0) return 1;

  const cat = categoryMultiplier(p.category);
  const age = ageFactor(p.age_days);
  const watchers = watcherFactor(p.watchers);
  const tx = txFactor(p.tx_count);
  const liq = liquidityFactor(p.liquidity_usd, p.tvl_usd);
  const fee = feeFactor(p.fee_bps);
  const em = emissionsFactor(p.emissions);

  const value = base * cat * age * watchers * tx * liq * fee * em;
  return Math.max(Math.round(value), 1);
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

const STEP_TEMPLATES: Record<string, string[]> = {
  dex: [
    'Watch the {name} pool depth on {slug} before committing capital; thin books mean your exit is someone else\'s entry.',
    'Provide liquidity to the {slug} pair only after checking the fee tier — a 5 bps pool on a $2M book is a rounding error, not a yield.',
    'Bridge stablecoins to {name} via the lowest-fee route and stake them in the concentrated LP position the protocol itself recommends.',
    'Track the {slug} daily volume on a Dune dashboard; if volume drops below $500K for three straight days, unwind the position before the fee decay hits.',
    'If {name} announces a token, claim the LP reward multiplier by keeping your position active through the snapshot block — do not withdraw and redeposit.',
    'Farm the {slug} emissions first, then rotate into the blue-chip pair once the emissions halve; the blue-chip pair is where the value accrues after the airdrop.',
  ],
  lending: [
    'Deposit USDC into the {slug} lending market only after checking the utilisation rate — above 80% utilisation means withdrawals queue behind borrowers.',
    'Borrow against your LST position on {name} rather than selling the LST; the borrow rate is lower than the liquidation risk of unwinding.',
    'Supply the {slug} stablecoin market first, then lend the volatile pair once the utilisation stabilises above 40%; the volatile pair pays more but is thinner.',
    'If {name} issues a token, the airdrop snapshot likely captures supply-side lenders — keep your deposit live through the snapshot window and do not borrow against it.',
    'Set a health factor above 2.0 on any {slug} borrow position; a health factor below 1.5 means one 5% price move liquidates you.',
    'Farm the {slug} incentive emissions by supplying to the market the protocol flags as "boosted" — the boost multiplier is the difference between 3% and 8% APR.',
  ],
  bridge: [
    'Bridge USDC to {name} via the {slug} canonical bridge and wait for the 12-block finality before trading; bridging and immediately swapping is how you lose to MEV.',
    'Compare the {slug} bridge fee against the L1 gas cost — if the bridge fee exceeds $2, wait for a batch window or use a liquidity-provider bridge instead.',
    'Provide liquidity to the {slug} bridge pool only if the bridge volume exceeds $10M weekly; below that, the impermanent loss exceeds the fees.',
    'If {name} launches a token, bridge-side liquidity providers are the most likely airdrop recipients — keep your {slug} LP position active through the snapshot.',
    'Watch the {slug} bridge for out-of-band messages; a bridge that processes messages off-chain is a bridge that can freeze.',
    'Farm the {slug} bridge by running a relayer node if the protocol rewards relayers; the reward is small but the uptime requirement is the moat.',
  ],
  yield: [
    'Deposit into the {slug} yield strategy only after reading the strategy code — a "yield" product that does not disclose its source of yield is a black box.',
    'Check the {name} strategy\'s historical max drawdown; if it exceeds 15%, the yield is not worth the principal risk.',
    'If {slug} auto-compounds, verify the compounding frequency matches the fee schedule — compounding every block on a 5 bps fee strategy is a fee bleed.',
    'If {name} issues a token, the strategy depositors are the likely airdrop recipients — keep the position live and do not withdraw during the snapshot window.',
    'Farm the {slug} strategy by supplying the base asset the strategy is long on; the strategy yield is additive to your base-asset exposure.',
    'Set a stop-loss on the {slug} strategy at 10% drawdown; yield strategies that do not stop-loss are yield strategies that will eventually be a bad story.',
  ],
  lp: [
    'Provide liquidity to the {slug} concentrated range only if you can rebalance weekly; a static range in a trending market is a slow bleed.',
    'Check the {name} LP token\'s secondary market depth before depositing; if the LP token does not trade, you cannot exit without the protocol\'s permission.',
    'If {slug} has a fee switch, model the fee switch\'s effect on your APR — a fee switch that halves the fee halves your yield and doubles your impermanent loss.',
    'If {name} launches a token, LP providers are the most likely airdrop recipients — keep the {slug} position active through the snapshot and do not rebalance out of the range.',
    'Farm the {slug} emissions by providing liquidity to the pair the protocol flags as "boosted"; the boost is the difference between farming and not farming.',
    'Exit the {slug} position before the emissions end, not after; the post-emissions APR is the real APR, and it is usually 80% lower.',
  ],
  other: [
    'Read the {name} documentation before depositing; a protocol that does not document its risk model is a protocol that does not understand its own risk.',
    'Check the {slug} audit status — an unaudited protocol with TVL above $5M is a protocol that is asking for a hack.',
    'If {name} issues a token, the early users are the likely airdrop recipients — keep your {slug} position active through the snapshot window.',
    'Farm the {slug} incentives by using the protocol in its intended way; the airdrop rewards usage, not capital.',
    'Set a position size that is less than 5% of your portfolio; a single-protocol position above 5% is a concentrated bet, not a farm.',
    'Exit the {slug} position before the narrative changes; narratives change faster than protocols can upgrade their code.',
  ],
};

function buildFarmSteps(p: SnapshotProtocol): string[] {
  const templates = STEP_TEMPLATES[p.category] ?? STEP_TEMPLATES.other;
  const steps: string[] = [];
  for (const tpl of templates) {
    steps.push(tpl.replace(/\{name\}/g, p.name).replace(/\{slug\}/g, p.slug));
  }
  // Ensure 3-12 steps; pad or trim.
  while (steps.length < 3) {
    steps.push(`Monitor ${p.slug} on a dashboard and set alerts for TVL drops above 10% in 24 hours.`);
  }
  return steps.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar['radar'] } {
  const scored = snapshot.protocols.map((p) => ({
    protocol: p,
    value: scoreProtocol(p),
  }));

  // Sort by value descending; stable sort preserves input order for ties.
  scored.sort((a, b) => b.value - a.value);

  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: buildFarmSteps(s.protocol),
  }));

  // Enforce strictly decreasing values: if two adjacent rows tie, decrement
  // the later one by 1 until it is strictly less.
  for (let i = 1; i < rows.length; i++) {
    while (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd -= 1;
    }
  }

  // Ensure all values are positive integers.
  for (const row of rows) {
    if (row.implied_value_usd < 1) row.implied_value_usd = 1;
  }

  // Radar summary.
  const tvls = snapshot.protocols.map((p) => p.tvl_usd).filter((v) => v > 0);
  tvls.sort((a, b) => a - b);
  const median_tvl = tvls.length > 0 ? tvls[Math.floor(tvls.length / 2)] : 0;

  const catMap = new Map<string, number>();
  for (const p of snapshot.protocols) {
    catMap.set(p.category, (catMap.get(p.category) ?? 0) + 1);
  }
  const total = snapshot.protocols.length || 1;
  const categories = Array.from(catMap.entries())
    .map(([name, count]) => ({ name, count, share: count / total }))
    .sort((a, b) => b.count - a.count);

  const radar = {
    generated_at: snapshot.generated_at,
    version: snapshot.version,
    total_protocols: snapshot.protocols.length,
    watchlist_count: snapshot.protocols.filter((p) => p.watchlist).length,
    median_tvl: median_tvl,
    categories,
  };

  return { board: { rows }, radar };
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Board gate
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i}: slug ${r?.slug} not in snapshot`;
    }
    if (seen.has(r.slug)) return `row ${i}: duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i}: rank ${r.rank} expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) {
      return `row ${i}: implied_value_usd ${r.implied_value_usd} not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i}: implied_value_usd ${r.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i}: farm_steps count ${r.farm_steps?.length} outside 3..12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const s = r.farm_steps[j];
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} step ${j}: length ${s?.length} outside 20..600`;
      }
    }
  }

  // Watchlist coverage.
  const watchlist = snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug);
  for (const slug of watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}
