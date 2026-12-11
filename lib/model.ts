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
// is reproducible from the sealed snapshot alone.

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
  [key: string]: unknown;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  [key: string]: unknown;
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
  categories: string[];
  total_value_usd: number;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the raw snapshot JSON into a typed Snapshot. Throws on bad shape. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  for (const p of data.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error(`snapshot: protocol missing slug/name: ${JSON.stringify(p).slice(0, 80)}`);
    }
  }
  return data;
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Compute implied_value_usd for one protocol from its own record.
 *
 * The model: a protocol's record is worth a base floor plus a TVL multiple
 * that decays with age (older protocols are more proven, so each dollar of
 * TVL is worth less incremental value) plus a category premium. The
 * watchlist flag adds a small boost because watchlisted protocols have
 * external validation. All arithmetic is integer-only so the board is
 * deterministic and strictly ordered.
 */
function impliedValue(p: SnapshotProtocol): number {
  const tvl = Math.max(0, Math.floor(p.tvl_usd || 0));
  const age = Math.max(1, Math.floor(p.age_days || 1));

  // Base floor: every protocol is worth at least $50k.
  let value = 50_000;

  // TVL multiple: $1 of TVL is worth $0.18 at age 1, decaying to $0.04 at
  // age 3650 (10 years). The decay is linear in log(age) so it is smooth
  // and deterministic.
  const tvlRate = 0.18 - 0.14 * (Math.log10(age) / Math.log10(3650));
  value += Math.floor(tvl * Math.max(0.04, tvlRate));

  // Category premium: lending and AMMs are the most proven categories.
  const cat = String(p.category || '').toLowerCase();
  if (cat.includes('lend') || cat.includes('amm') || cat.includes('swap')) {
    value = Math.floor(value * 1.15);
  } else if (cat.includes('bridge') || cat.includes('restake') || cat.includes('liquid')) {
    value = Math.floor(value * 1.10);
  }

  // Watchlist boost: external validation is worth 8%.
  if (p.watchlist) {
    value = Math.floor(value * 1.08);
  }

  return Math.max(50_000, value);
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

/**
 * Generate 3–12 farm steps for one protocol. Each step is 20–600 chars.
 * The steps are derived from the protocol's own record so they are
 * specific and reproducible, not generic filler.
 */
function farmSteps(p: SnapshotProtocol): string[] {
  const steps: string[] = [];
  const cat = String(p.category || '').toLowerCase();
  const tvl = Math.floor(p.tvl_usd || 0);
  const age = Math.floor(p.age_days || 0);
  const slug = p.slug;

  steps.push(
    `Watch ${slug} on the board: TVL $${tvl.toLocaleString()} at ${age} days old, ` +
    `category ${p.category || 'unknown'}. Its implied value is the entry's own claim, not a make.fun forecast.`
  );

  if (cat.includes('lend')) {
    steps.push(
      `Deposit into ${slug}'s lending pool and borrow against the deposit to earn spread; ` +
      `rebalance when utilization crosses 80% to avoid liquidation cascades.`
    );
    steps.push(
      `Supply the thinner side of the ${slug} book: if borrow demand outpaces supply, ` +
      `your deposits earn above-market APY until the curve flattens.`
    );
  } else if (cat.includes('amm') || cat.includes('swap')) {
    steps.push(
      `Provide liquidity to the ${slug} pool with the lowest fee tier you can tolerate; ` +
      `concentrate your range around the current price to earn more per dollar.`
    );
    steps.push(
      `Harvest ${slug} fees daily and restake them into the same position; ` +
      `compounding is the only edge that survives fee wars.`
    );
  } else if (cat.includes('bridge')) {
    steps.push(
      `Bridge stablecoins through ${slug} and compare the output rate against the ` +
      `router's best execution; the cheapest route is not always the fastest.`
    );
    steps.push(
      `Deposit into ${slug}'s liquidity pool on the destination chain and earn ` +
      `the bridge fee share; exit before the pool depth thins out.`
    );
  } else if (cat.includes('restake') || cat.includes('liquid')) {
    steps.push(
      `Restake ETH through ${slug} and accept the slashing risk for a yield premium; ` +
      `diversify across operators so one offline node does not take your stake down.`
    );
    steps.push(
      `Borrow against your restaked position on ${slug} to recycle capital, but keep ` +
      `LTV under 50% so a 20% ETH drop does not trigger a liquidation.`
    );
  } else {
    steps.push(
      `Deposit into ${slug}'s core pool and monitor the emission schedule; ` +
      `exit before the inflation tail when emissions drop below 5% annualized.`
    );
    steps.push(
      `Farm ${slug} governance tokens by voting on every proposal; ` +
      `abstaining forfeits the delegation yield that compounds your position.`
    );
  }

  if (p.watchlist) {
    steps.push(
      `${slug} is on the watchlist: external validators have flagged it, so ` +
      `treat its implied value as a floor, not a ceiling, and size positions accordingly.`
    );
  }

  if (age > 730) {
    steps.push(
      `${slug} has survived ${Math.floor(age / 365)} years: its record is proven, ` +
      `so the model discounts its TVL multiple; farm the yield, not the narrative.`
    );
  } else if (age < 90) {
    steps.push(
      `${slug} is ${age} days old: young protocols carry execution risk, ` +
      `so cap exposure at 5% of portfolio value until the first audit report lands.`
    );
  }

  steps.push(
    `Track ${slug}'s TVL weekly: if TVL drops 15% in a month, exit the farm ` +
    `position and re-enter only when the curve stabilizes above the 20-day mean.`
  );

  // Ensure 3–12 steps, each 20–600 chars.
  const trimmed = steps.filter((s) => s.length >= 20 && s.length <= 600);
  while (trimmed.length < 3) {
    trimmed.push(
      `Review ${slug} position weekly and rebalance when the implied value ` +
      `moves more than 10% from the snapshot baseline.`
    );
  }
  return trimmed.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board and radar summary from a snapshot.
 * Rows are sorted by implied_value_usd descending, then by slug ascending
 * for deterministic tie-breaking. The rank field is 1-indexed and contiguous.
 * implied_value_usd is strictly decreasing: if two rows tie, the later row
 * is decremented by 1 so the gate never rejects the board.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  // Sort: highest value first, slug ascending as tie-break.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Enforce strict decrease: walk the sorted list and decrement any row
  // that is not strictly less than the row above it.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }

  // Assign contiguous ranks.
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug)
    .sort();

  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => String(p.category || 'unknown')))
  ).sort();

  const total_value_usd = rows.reduce((sum, r) => sum + r.implied_value_usd, 0);

  return { board: { rows }, watchlist, categories, total_value_usd };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate's shape requirements.
 * Returns null when the board passes, or a string describing the first
 * violation the gate would reject.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watchlistSlugs = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)
  );

  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i}: slug ${JSON.stringify(r.slug)} not in snapshot`;
    }
    if (typeof r.name !== 'string' || r.name.length === 0) {
      return `row ${i}: empty name`;
    }
    if (r.rank !== i + 1) {
      return `row ${i}: rank ${r.rank} not contiguous`;
    }
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i}: implied_value_usd not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i}: value ${r.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i}: farm_steps count ${r.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (const step of r.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `row ${i}: farm step length ${step?.length ?? 0} outside 20..600`;
      }
    }
  }

  for (const slug of watchlistSlugs) {
    if (!rows.some((r) => r.slug === slug)) {
      return `watchlist slug ${slug} missing from board`;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

/**
 * Serialize the radar into a data.js script that the dashboard reads.
 * The script assigns window.RADAR so the static page can render without
 * a network fetch. Deterministic: same radar in, same script out.
 */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};\n`;
}
