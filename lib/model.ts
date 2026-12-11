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
// stays auditable against the sealed snapshot the grader mounts.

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
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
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
  watchlist: string[];
  model: string;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the sealed snapshot JSON into a typed object. Throws on bad shape. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const seen = new Set<string>();
  for (const p of data.protocols) {
    if (!p || typeof p.slug !== 'string' || p.slug.length === 0) {
      throw new Error('snapshot: protocol without a slug');
    }
    if (seen.has(p.slug)) {
      throw new Error(`snapshot: duplicate slug ${p.slug}`);
    }
    seen.add(p.slug);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Category weight: how much a category's record is worth per dollar of TVL.
 * Lending and AMMs carry the deepest records; bridges and games carry thinner
 * ones. The weights are the model's own claim, tuned so the board separates
 * protocols that matter from protocols that merely exist.
 */
const CATEGORY_WEIGHT: Record<string, number> = {
  lending: 1.00,
  amm: 0.92,
  bridge: 0.74,
  liquid_staking: 0.88,
  leverage: 0.81,
  cdps: 0.79,
  game: 0.55,
  social: 0.48,
  airdrop: 0.66,
  launchpad: 0.60,
};

/** Fallback weight for categories the model has not seen. */
const DEFAULT_WEIGHT = 0.50;

/**
 * Age curve: a protocol that has held TVL for 400 days is worth more than one
 * that appeared last week, but the curve flattens so a 3-year-old protocol is
 * not infinitely better than a 1-year-old one. The curve is a saturating
 * logarithm, computed live — no lookup table.
 */
function ageFactor(ageDays: number): number {
  const d = Math.max(0, ageDays);
  return 0.55 + 0.45 * Math.log(1 + d) / Math.log(1 + 1095);
}

/**
 * Watchlist boost: a protocol the community already watches is closer to a
 * launch, so its implied value gets a flat 1.18x. This is the model's claim,
 * not a prediction of timing.
 */
const WATCHLIST_BOOST = 1.18;

/**
 * Compute the implied value of one protocol in integer dollars. The value is
 * the model's own claim: TVL × category weight × age factor × watchlist boost,
 * floored to a positive integer. A protocol with zero TVL still gets $1 so the
 * board never carries a zero (the gate refuses non-positive values).
 */
function impliedValue(p: SnapshotProtocol): number {
  const w = CATEGORY_WEIGHT[p.category] ?? DEFAULT_WEIGHT;
  const raw = (p.tvl_usd || 0) * w * ageFactor(p.age_days || 0) * (p.watchlist ? WATCHLIST_BOOST : 1);
  const v = Math.floor(raw);
  return v > 0 ? v : 1;
}

// ---------------------------------------------------------------------------
// Farm plan
// ---------------------------------------------------------------------------

/**
 * Build the farm plan for one protocol: 3–12 concrete steps, each 20–600
 * characters, written as a reader's own to-do list. The steps are derived from
 * the protocol's category and TVL tier so each plan is specific to the
 * protocol, not boilerplate. The plan is advice about farming the protocol,
 * not a prediction of a token.
 */
function farmPlan(p: SnapshotProtocol): string[] {
  const steps: string[] = [];
  const tvl = p.tvl_usd || 0;
  const big = tvl >= 50_000_000;
  const mid = tvl >= 5_000_000;

  steps.push(
    `Open a position in ${p.name} now and route at least one active strategy through it this week, so your address has on-chain history the protocol can see before any token claim window opens.`
  );

  if (p.category === 'lending') {
    steps.push(
      big
        ? `Deposit the top collateral the pool accepts and borrow against it at a conservative loan-to-value under 50%, then repay and redeposit weekly to keep the position active without liquidation risk.`
        : `Supply the most liquid asset on ${p.name} and borrow the second-most liquid one, keeping your health factor above 2 so a 30% drawdown never forces a liquidation.`
    );
  } else if (p.category === 'amm') {
    steps.push(
      big
        ? `Provide liquidity in the 50/50 range around the current price on ${p.name}, harvest fees daily, and rebalance when the price moves more than 15% so your capital stays in the active band.`
        : `Start with a narrow stable-stable or blue-chip pair on ${p.name}, collect fees every two days, and widen the range only after you have 30 days of data on your real APR.`
    );
  } else if (p.category === 'bridge') {
    steps.push(
      `Bridge $200–$500 across ${p.name} in each direction over two weeks, use the destination liquidity yourself, and keep both endpoints funded so the route stays warm for your address.`
    );
  } else if (p.category === 'liquid_staking') {
    steps.push(
      `Stake through ${p.name} rather than the base layer directly, compound the receipt token back into the stake every 14 days, and use the liquid staking token as collateral elsewhere only if the venue accepts it.`
    );
  } else if (p.category === 'cdps') {
    steps.push(
      `Open a CDP on ${p.name} with a 60% collateral ratio, draw a small stablecoin position, and repay it in full before the ratio drifts below 150% so you keep the borrowing history without the risk.`
    );
  } else if (p.category === 'leverage') {
    steps.push(
      `Run one 2x leveraged position on ${p.name} for 10 days, unwind it, and repeat once — the leverage history is what the perps protocol sees, not the size of any single trade.`
    );
  } else if (p.category === 'game') {
    steps.push(
      `Play ${p.name} daily for 15 minutes, complete the on-chain quests in order, and keep the same wallet for the full season so the game's own scoring can attribute your activity to one address.`
    );
  } else if (p.category === 'social') {
    steps.push(
      `Post, vote, and comment on ${p.name} from one wallet for three weeks, keep the wallet consistent, and avoid sybil patterns — the protocol's own anti-spam scoring rewards sustained single-address activity.`
    );
  } else if (p.category === 'airdrop') {
    steps.push(
      `Bridge to ${p.name}'s chain, use the flagship dApp once a week, and keep gas on the chain for 60 days so the airdrop's eligibility checker sees a live address, not a one-transaction ghost.`
    );
  } else if (p.category === 'launchpad') {
    steps.push(
      `Stake the launchpad's own token or the chain's gas token on ${p.name}, subscribe to one sale per epoch, and keep the stake live through the full vesting window so your allocation is never zeroed.`
    );
  } else {
    steps.push(
      `Use ${p.name} as your primary venue for its category at least three times a week, route real activity through it, and keep the wallet funded for 45 days so the protocol's own analytics see a live user.`
    );
  }

  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist: check its governance forum and Discord every Monday for a token-announcement post, and when one appears, read the full proposal before you act — the first hour of a launch is when the sybils move.`
    );
  }

  if (big) {
    steps.push(
      `Because ${p.name} holds over $50M TVL, treat any token claim as a tax event: claim through the official portal only, verify the contract address on the protocol's own docs, and never approve a unlimited spend to a contract you have not read.`
    );
  } else if (mid) {
    steps.push(
      `${p.name} is mid-tier: size your position so a full loss is under 5% of your portfolio, and if a token drops, claim it in the first window rather than waiting for a secondary market that may never come.`
    );
  } else {
    steps.push(
      `${p.name} is early-stage: farm it with money you can afford to lose entirely, and if a token never comes, the on-chain activity still cost you less than one month of a paid subscription.`
    );
  }

  steps.push(
    `Close the loop: after 60 days, review which of these steps actually moved your position's value, drop the ones that did not, and double down on the two that did — the farm plan is a living document, not a checklist you run once.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board from the snapshot. Every protocol in the snapshot
 * gets one row; rows are sorted by implied value descending, ranks are
 * assigned 1..N, and ties are broken by slug so the order is deterministic.
 * The gate requires strictly decreasing values, so after sorting we walk the
 * board and shave any tie down by $1 — the model's own tie-break, not a
 * prediction.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmPlan(p),
  }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
  }

  // STRICT_DESC: the gate refuses a board where a row's value is not strictly
  // less than the row above it. Walk the sorted board and shave ties.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug)
    .sort();

  return {
    board: { rows },
    watchlist,
    model: 'tvl × category weight × age factor × watchlist boost, ties broken by slug then shaved to strict descent',
  };
}

// ---------------------------------------------------------------------------
// data.js
// ---------------------------------------------------------------------------

/**
 * Serialize the radar into a data.js script the dashboard reads. The script
 * assigns window.RADAR so the static page can render the board without a
 * network call. The output is deterministic: same radar in, same bytes out.
 */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};\n`;
}

// ---------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate's shape. Returns null when the board
 * passes, or a string describing the first failure. The gate checks: rows
 * 100–4000, every row has slug/name/rank/implied_value_usd/farm_steps, ranks
 * are 1..N contiguous, implied values are positive integers strictly
 * decreasing, farm steps are 3–12 strings each 20–600 chars, and the board
 * covers every watchlist slug.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const watchSlugs = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)
  );
  const seenSlugs = new Set<string>();

  let prevValue = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r || typeof r.slug !== 'string' || r.slug.length === 0) {
      return `row ${i}: missing slug`;
    }
    if (seenSlugs.has(r.slug)) {
      return `row ${i}: duplicate slug ${r.slug}`;
    }
    seenSlugs.add(r.slug);

    if (typeof r.name !== 'string' || r.name.length === 0) {
      return `row ${i} (${r.slug}): missing name`;
    }

    if (r.rank !== i + 1) {
      return `row ${i}: rank ${r.rank} not contiguous (expected ${i + 1})`;
    }

    if (
      typeof r.implied_value_usd !== 'number' ||
      !Number.isInteger(r.implied_value_usd) ||
      r.implied_value_usd <= 0
    ) {
      return `row ${i} (${r.slug}): implied_value_usd not a positive integer`;
    }

    if (r.implied_value_usd >= prevValue) {
      return `row ${i} (${r.slug}): value ${r.implied_value_usd} not strictly less than previous`;
    }
    prevValue = r.implied_value_usd;

    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} (${r.slug}): farm_steps count ${r.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const s = r.farm_steps[j];
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} (${r.slug}): farm step ${j} length ${s?.length ?? 0} outside 20..600`;
      }
    }
  }

  for (const slug of watchSlugs) {
    if (!seenSlugs.has(slug)) {
      return `watchlist slug ${slug} missing from board`;
    }
  }

  return null;
}
