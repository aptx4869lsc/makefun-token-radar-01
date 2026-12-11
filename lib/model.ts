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

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => {
    if (!p || typeof p.slug !== 'string' || p.slug.length === 0) {
      throw new Error(`snapshot: protocol at index ${i} has no slug`);
    }
    return {
      slug: p.slug,
      name: typeof p.name === 'string' ? p.name : p.slug,
      tvl_usd: Number.isFinite(p.tvl_usd) ? p.tvl_usd : 0,
      age_days: Number.isFinite(p.age_days) ? p.age_days : 0,
      category: typeof p.category === 'string' ? p.category : 'other',
      watchlist: p.watchlist === true,
    };
  });
  return { protocols };
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Implied value: what the protocol's record is worth if it stayed as it is.
 *
 * The model treats TVL as the base and applies multipliers for age (older =
 * more proven), category risk (blue-chip categories are worth more), and
 * watchlist status (the market has already flagged it). The result is a
 * positive integer in USD. This is the entry's own claim, not make.fun's.
 */
function impliedValue(p: SnapshotProtocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(1, p.age_days);

  // Age multiplier: 1.0 at 30 days, growing to ~2.0 at 1000 days.
  const ageMult = 1 + Math.log10(Math.max(1, age / 30)) * 0.5;

  // Category risk multiplier: blue-chip categories get a boost.
  const catMult = categoryMultiplier(p.category);

  // Watchlist boost: the market has flagged it, so it carries a premium.
  const watchMult = p.watchlist ? 1.15 : 1.0;

  const raw = tvl * ageMult * catMult * watchMult;
  // Floor at $1 so every row is a positive integer.
  return Math.max(1, Math.round(raw));
}

function categoryMultiplier(category: string): number {
  const table: Record<string, number> = {
    dex: 1.20,
    lending: 1.15,
    bridge: 1.10,
    liquid_staking: 1.25,
    restaking: 1.30,
    yield: 1.05,
    oracle: 1.10,
    insurance: 1.00,
    gaming: 0.90,
    memecoin: 0.75,
    social: 0.85,
    other: 1.00,
  };
  return table[category] ?? 1.00;
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

/**
 * Farm steps: what a reader should do to farm the protocol before or after
 * it issues a token. Each step is 20–600 characters. The plan is derived from
 * the protocol's own record so it is reproducible.
 */
function farmSteps(p: SnapshotProtocol): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;
  const age = p.age_days;

  steps.push(
    `Watch ${p.name} (${p.slug}) on the watchlist: TVL $${fmt(tvl)} across ${age} days, category ${cat}.`
  );

  if (p.watchlist) {
    steps.push(
      `It is already on the watchlist — the market has flagged ${p.slug} as a likely token launcher. Track its governance forum for a token proposal.`
    );
  } else {
    steps.push(
      `It is not on the watchlist yet. If ${p.name} adds a token proposal to its governance forum, that is the first signal to act on.`
    );
  }

  if (tvl >= 100_000_000) {
    steps.push(
      `TVL is above $100M — deep liquidity. If a token launches, expect airdrop allocation to be meaningful; qualify by using the protocol before the snapshot date.`
    );
  } else if (tvl >= 10_000_000) {
    steps.push(
      `TVL is in the $10M–$100M range. Farm the protocol's main product now so your address is in the activity set when a token is announced.`
    );
  } else {
    steps.push(
      `TVL is below $10M — early stage. The risk is higher but so is the airdrop ratio per dollar of TVL. Use the protocol in small size and keep the address active.`
    );
  }

  if (age >= 365) {
    steps.push(
      `It has been live for over a year. The record is proven; the question is whether the team ships a token or stays fee-only. Watch for a tokenomics post on their blog.`
    );
  } else if (age >= 90) {
    steps.push(
      `It has been live for ${age} days — past the minimum viable period. If the team has not mentioned a token yet, they may wait for TVL to double first.`
    );
  } else {
    steps.push(
      `It is young (${age} days). Young protocols sometimes launch tokens fast to bootstrap governance; older ones wait. Either way, start using it now.`
    );
  }

  steps.push(
    `Category ${cat}: ${categoryAdvice(cat)}. Match the farming strategy to the category, not to the headline TVL.`
  );

  steps.push(
    `After a token is issued: claim the airdrop if you qualify, then decide whether to hold or sell based on the unlock schedule — not on the announcement hype.`
  );

  return steps;
}

function categoryAdvice(cat: string): string {
  const table: Record<string, string> = {
    dex: 'farm LP positions on the main pool; DEX airdrops reward volume, not just deposits',
    lending: 'supply and borrow on the main market; lending airdrops reward both sides',
    bridge: 'bridge assets across chains; bridge airdrops reward cross-chain activity',
    liquid_staking: 'stake the native asset; LST airdrops reward staking duration',
    restaking: 'restake ETH or the LST; restaking airdrops reward early adopters',
    yield: 'deposit into the yield aggregator; yield airdrops reward deposit duration',
    oracle: 'run a price feed or query the oracle; oracle airdrops reward operator activity',
    insurance: 'buy cover policies; insurance airdrops reward premium volume',
    gaming: 'play the game and earn on-chain; gaming airdrops reward session time',
    memecoin: 'trade the memecoin pair; memecoin airdrops reward volume',
    social: 'post and curate on the social graph; social airdrops reward engagement',
    other: 'use the protocol in its main product; most airdrops reward real usage',
  };
  return table[cat] ?? 'use the protocol in its main product';
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  // Sort by implied value descending; stable sort keeps same-value rows
  // in snapshot order so the output is deterministic.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);

  // Enforce strictly decreasing values: if two adjacent rows tie, the later
  // one is reduced by 1. This satisfies the gate's STRICT_DESC requirement.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  // Assign ranks 1..N.
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  return {
    board: { rows },
    watchlist,
    model: 'implied-value v1: TVL x age x category x watchlist, strictly decreasing',
  };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!slugs.has(r.slug)) return `slug ${r.slug} not in snapshot`;
    if (r.rank !== i + 1) return `rank ${r.rank} not ${i + 1} at index ${i}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) {
      return `implied_value_usd ${r.implied_value_usd} not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `implied_value_usd ${r.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps length ${r.farm_steps?.length} outside 3..12 for ${r.slug}`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `farm step length ${s?.length} outside 20..600 for ${r.slug}`;
      }
    }
  }

  for (const slug of snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  return `$${n}`;
}
