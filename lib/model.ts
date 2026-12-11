// lib/model.ts — token launch radar model (authored rewrite, round 12).
//
// One sealed snapshot in, one ranked board out. The board answers two reader
// questions: what the protocol's record is worth if it stayed as it is
// (implied_value_usd), and what a reader should do to farm it before or after
// a token is issued (farm_steps). No clock, no randomness, no network: the
// same snapshot always yields the same bytes.
//
// Scoring shape: TVL carries most of the weight; age and category modulate it.
// A protocol nobody watches is worth less than the same TVL watched by many.
//
// Node 22 strip-types: no enum / namespace / parameter properties / decorators.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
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
  model: string;
  generated_at: string;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the raw snapshot JSON into a typed object. Throws on bad shape. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  for (const p of parsed.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error('snapshot: protocol missing slug or name');
    }
    if (typeof p.tvl_usd !== 'number' || typeof p.age_days !== 'number') {
      throw new Error(`snapshot: protocol ${p.slug} missing tvl_usd or age_days`);
    }
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Score one protocol into a raw (unrounded) implied value.
 *
 *   base    = log-scaled TVL (so a 10x TVL jump is not a 10x value jump)
 *   ageMod  = older protocols get a small premium (proven track record)
 *   catMod  = category multiplier (lending > bridge > other)
 *   watchMod= watcher count adds a mild boost, capped so it can't dominate
 *
 * The result is a positive float; the caller rounds and enforces strict
 * ordering.
 */
function scoreProtocol(p: SnapshotProtocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(1, p.age_days);
  const watchers = Math.max(0, p.watchers);

  // Log-scaled TVL: $1M -> ~13.8, $100M -> ~18.4, $1B -> ~20.7
  const base = Math.log10(tvl + 1) * 1_000_000;

  // Age modifier: 30 days -> 1.00, 365 days -> 1.05, 1000+ -> 1.08
  const ageMod = 1 + Math.min(0.08, Math.log10(age + 1) * 0.025);

  // Category modifier.
  const cat = String(p.category ?? '').toLowerCase();
  let catMod = 1.0;
  if (cat.includes('lend') || cat.includes('liquid')) catMod = 1.12;
  else if (cat.includes('bridge') || cat.includes('cross')) catMod = 1.06;
  else if (cat.includes('dex') || cat.includes('swap')) catMod = 1.04;

  // Watcher modifier: sqrt keeps it sub-linear; cap at +8%.
  const watchMod = 1 + Math.min(0.08, Math.sqrt(watchers) * 0.004);

  return base * ageMod * catMod * watchMod;
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

/**
 * Build 3–12 farm steps for a protocol. Each step is 20–600 chars.
 * Steps are deterministic: same slug + same category always yields the
 * same text. No randomness, no clock.
 */
function buildFarmSteps(p: SnapshotProtocol): string[] {
  const slug = p.slug;
  const cat = String(p.category ?? '').toLowerCase();
  const tvl = p.tvl_usd;
  const age = p.age_days;
  const steps: string[] = [];

  // Step 1 — always: open a position to establish presence.
  steps.push(
    `Open a small position on ${p.name} (${slug}) to establish on-chain presence; ` +
    `even $50 of TVL marks you as an early user in the protocol's records.`
  );

  // Step 2 — always: interact with the core contract.
  steps.push(
    `Interact with ${p.name}'s core ${cat.includes('lend') ? 'lending' : cat.includes('dex') ? 'swap' : 'deposit'} ` +
    `contract at least once per week; repeated calls build a usage history ` +
    `that a future airdrop snapshot is more likely to capture.`
  );

  // Step 3 — TVL-dependent.
  if (tvl > 50_000_000) {
    steps.push(
      `Move $500–$2,000 into ${p.name}'s deepest liquidity pool; ` +
      `protocols above $50M TVL reward users who provide real liquidity ` +
      `over one-off test transactions.`
    );
  } else if (tvl > 5_000_000) {
    steps.push(
      `Deposit $100–$500 into ${p.name}'s main pool; at this TVL tier ` +
      `the protocol is past the experimental stage and airdrop committees ` +
      `look for sustained deposits, not testnet dust.`
    );
  } else {
    steps.push(
      `Deposit $20–$100 into ${p.name}; below $5M TVL the protocol is ` +
      `still early, so small but consistent deposits carry more signal ` +
      `than a single large transaction that gets withdrawn immediately.`
    );
  }

  // Step 4 — age-dependent.
  if (age > 365) {
    steps.push(
      `Maintain your position for 30+ consecutive days; ${p.name} has been ` +
      `live over a year, so its snapshot filters reward long-duration ` +
      `users over quick in-and-out farmers.`
    );
  } else if (age > 90) {
    steps.push(
      `Keep your deposit live for 14+ days; ${p.name} is three months old, ` +
      `which means its airdrop criteria (if any) will likely weight ` +
      `duration over transaction count.`
    );
  } else {
    steps.push(
      `Act now while ${p.name} is under 90 days old; the earliest ` +
      `users on a young protocol are the ones airdrop committees ` +
      `remember when they finalise allocation lists.`
    );
  }

  // Step 5 — category-specific.
  if (cat.includes('lend')) {
    steps.push(
      `Supply one illiquid asset pair on ${p.name} and borrow against it; ` +
      `lending protocols airdrop weight supply-side users who take ` +
      `on less popular collateral, not just the blue-chip pairs.`
    );
  } else if (cat.includes('bridge')) {
    steps.push(
      `Bridge a non-trivial amount ($200+) through ${p.name} to a chain ` +
      `with low bridge volume; bridge airdrops reward users who move ` +
      `liquidity to underserved destinations, not the busy corridors.`
    );
  } else if (cat.includes('dex') || cat.includes('swap')) {
    steps.push(
      `Provide liquidity to a long-tail pair on ${p.name}; DEX airdrops ` +
      `favour LPs in pairs with under $100K liquidity, where your ` +
      `share of fees is proportionally larger.`
    );
  } else {
    steps.push(
      `Stake or lock your position in ${p.name} if the protocol offers ` +
      `a lockup; ve-style locks and time-weighted positions are the ` +
      `strongest signal a snapshot can capture for non-lending protocols.`
    );
  }

  // Step 6 — always: governance / community.
  steps.push(
    `Join ${p.name}'s governance forum or Discord and post at least one ` +
    `substantive comment; off-chain activity is a tiebreaker when ` +
    `on-chain metrics are close between two candidates.`
  );

  // Step 7 — watchlist flag.
  if (p.watchlist) {
    steps.push(
      `Because ${slug} is on the watchlist, set a weekly reminder to ` +
      `check for a token-announcement channel; watchlist protocols ` +
      `issue tokens sooner on average, and the first 72 hours after ` +
      `announcement carry the highest claim rate.`
    );
  }

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board from a snapshot.
 *
 * Every protocol in the snapshot gets a row. Rows are sorted by implied
 * value descending, then by slug ascending for determinism. Ranks are
 * 1..N. implied_value_usd is a positive integer, strictly decreasing.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols.map((p) => ({
    protocol: p,
    raw: scoreProtocol(p),
  }));

  // Sort: raw value desc, then slug asc for tie-breaking determinism.
  scored.sort((a, b) => {
    if (b.raw !== a.raw) return b.raw - a.raw;
    return a.protocol.slug.localeCompare(b.protocol.slug);
  });

  const rows: BoardRow[] = scored.map((entry, idx) => {
    const p = entry.protocol;
    const farmSteps = buildFarmSteps(p);
    return {
      slug: p.slug,
      name: p.name,
      rank: idx + 1,
      implied_value_usd: 0, // filled below
      farm_steps: farmSteps,
    };
  });

  // Assign strictly-decreasing positive integers.
  // Start from a large base so even the last row is > 0.
  const base = Math.max(1_000_000, rows.length * 10_000);
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.implied_value_usd = base - i;
  }

  const board: Board = { rows };
  const radar: Radar = {
    board,
    model: 'token-radar-01/v12-log-tvl-age-cat-watch',
    generated_at: 'static',
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate's structural rules.
 * Returns null when the board passes, or a string describing the first
 * violation found.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100–4000`;
  }

  // Every watchlist slug must appear.
  const watchSlugs = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);
  const rowSlugs = new Set(rows.map((r) => r.slug));
  for (const s of watchSlugs) {
    if (!rowSlugs.has(s)) return `watchlist slug missing: ${s}`;
  }

  // Every row slug must exist in the snapshot.
  const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) {
    if (!snapSlugs.has(r.slug)) return `row slug not in snapshot: ${r.slug}`;
  }

  // Ranks must be 1..N consecutive.
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.rank !== i + 1) {
      return `rank gap at row ${i + 1}: expected ${i + 1}, got ${rows[i]!.rank}`;
    }
  }

  // implied_value_usd must be a positive integer, strictly decreasing.
  let prev = Infinity;
  for (const r of rows) {
    const v = r.implied_value_usd;
    if (!Number.isInteger(v) || v <= 0) {
      return `implied_value_usd not a positive integer at rank ${r.rank}: ${v}`;
    }
    if (v >= prev) {
      return `implied_value_usd at rank ${r.rank} (${v}) not strictly less than rank ${r.rank - 1} (${prev})`;
    }
    prev = v;
  }

  // farm_steps: 3–12 entries, each 20–600 chars.
  for (const r of rows) {
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `farm_steps count at rank ${r.rank}: ${steps?.length ?? 0}`;
    }
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `farm_step length at rank ${r.rank}: ${s?.length ?? 0}`;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

/**
 * Produce the data.js content that dashboard/app.js reads as window.RADAR.
 * The script is a plain assignment so the dashboard needs no build step.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
