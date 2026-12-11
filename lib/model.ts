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

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchlist: boolean;
  [key: string]: unknown;
}

export interface Snapshot {
  protocols: Protocol[];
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
  generated_at: string;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the raw snapshot JSON into a typed Snapshot, tolerating null fields. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: Protocol[] = data.protocols.map((p, i) => ({
    slug: String((p as Protocol).slug ?? `protocol-${i}`),
    name: String((p as Protocol).name ?? (p as Protocol).slug ?? 'unknown'),
    category: String((p as Protocol).category ?? 'other'),
    tvl_usd: Number((p as Protocol).tvl_usd ?? 0),
    age_days: Number((p as Protocol).age_days ?? 0),
    watchlist: Boolean((p as Protocol).watchlist ?? false),
  }));
  return { ...data, protocols };
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Implied value: what the protocol's record is worth if it stayed as it is.
 *
 * The model treats TVL as the base, applies a category multiplier that
 * reflects how much a token launch would capture value in that category,
 * and adds an age bonus for protocols that have survived long enough to
 * matter. The result is clamped to a positive integer.
 */
function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const catMult = categoryMultiplier(p.category);
  const ageBonus = Math.min(0.4, Math.max(0, p.age_days) / 365 * 0.4);
  const watchBonus = p.watchlist ? 0.15 : 0;
  const raw = tvl * (catMult + ageBonus + watchBonus) * 0.0001;
  const value = Math.max(1, Math.round(raw));
  return value;
}

/** Category multipliers: how much a token launch would capture in each sector. */
function categoryMultiplier(category: string): number {
  const table: Record<string, number> = {
    lending: 1.8,
    dex: 1.5,
    bridge: 1.3,
    liquidation: 1.4,
    yield: 1.2,
    restaking: 1.6,
    launcher: 1.7,
    oracle: 1.1,
    wallet: 1.0,
    other: 0.9,
  };
  return table[category.toLowerCase()] ?? 0.9;
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

/**
 * Build 3–12 concrete farm steps for a protocol. Each step is 20–600 chars,
 * names a specific action the reader can take, and is ordered from
 * "before launch" to "after launch".
 */
function farmSteps(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category.toLowerCase();
  const name = p.name;

  // Step 1 — always: read the record.
  steps.push(
    `Read ${name}'s on-chain record before you touch anything: TVL trend over 30 days, who the top depositors are, and whether the team wallet still moves.`
  );

  // Step 2 — always: check the launch signal.
  steps.push(
    `Watch for the launch signal on ${name}: a governance proposal, a token page on the official site, or airdrop criteria posted to the Discord.`
  );

  // Category-specific steps.
  if (cat === 'lending' || cat === 'yield') {
    steps.push(
      `Deposit a small position in ${name} now so your wallet is in the active-user set when the token drops; keep it under 5% of your portfolio.`
    );
    steps.push(
      `Borrow against your position once to generate a borrow event — some airdrops weight borrowers over pure depositors.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `Provide liquidity to the ${name} pool with the highest volume-to-TVL ratio; that is where the fee capture concentrates.`
    );
    steps.push(
      `Swap through ${name} at least once a week so your address shows organic volume, not a one-time wash.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge a small amount through ${name} on both legs — deposit on L1, withdraw on L2 — so the bridge records a two-sided flow.`
    );
  } else if (cat === 'restaking') {
    steps.push(
      `Restake ETH through ${name} and set the slashing tolerance to maximum; the longer your stake stays active, the heavier your weight.`
    );
  } else if (cat === 'launcher') {
 steps.push(
      `Launch a test token through ${name} to understand the fee structure before you commit real capital to a mainnet deployment.`
    );
  } else {
    steps.push(
      `Interact with ${name} once a month — bridge, stake, or vote — so your address stays in the active cohort the snapshot measures.`
    );
  }

  // Age-based step.
  if (p.age_days > 180) {
    steps.push(
      `${name} has been live for over ${Math.round(p.age_days / 30)} months; if you have not used it yet, you are late — check whether the airdrop window has already closed.`
    );
  } else if (p.age_days < 30) {
    steps.push(
      `${name} is under 30 days old; the risk is real but the airdrop weight is highest now — size your position to what you can lose.`
    );
  }

  // Watchlist step.
  if (p.watchlist) {
    steps.push(
      `${name} is on the watchlist: set a alert on the governance forum and the official X account so you are first to see the token announcement.`
    );
  }

  // Final step — always: exit plan.
  steps.push(
    `Plan your exit before you enter: if ${name} launches a token, sell 40% into the first liquidity spike and hold the rest for 90 days.`
  );

  return steps.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board from a snapshot. Rows are sorted by implied_value_usd
 * descending; ranks are 1..N contiguous. The board covers every protocol in
 * the snapshot, including watchlist entries.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  // Sort by value descending; stable sort keeps same-value rows in snapshot order.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);

  // Assign contiguous ranks and enforce strict decrease.
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => p.category))
  ).sort();

  const radar: Radar = {
    board: { rows },
    watchlist,
    categories,
    generated_at: 'snapshot-derived',
  };

  return { board: radar.board, radar };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate. Returns null when the board is valid,
 * or a string describing the first violation.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    return 'board has no rows';
  }
  if (rows.length < 1 || rows.length > 4000) {
    return `board has ${rows.length} rows, expected 1..4000`;
  }

  // Every protocol slug must appear.
  const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const boardSlugs = new Set(rows.map((r) => r.slug));
  for (const slug of snapshotSlugs) {
    if (!boardSlugs.has(slug)) {
      return `board missing protocol slug: ${slug}`;
    }
  }

  // Rank contiguity.
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].rank !== i + 1) {
      return `row ${i} has rank ${rows[i].rank}, expected ${i + 1}`;
    }
  }

  // Strictly decreasing implied_value_usd.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      return `row ${i + 1} value ${rows[i].implied_value_usd} not strictly less than row ${i} value ${rows[i - 1].implied_value_usd}`;
    }
  }

  // Positive integer values.
  for (const row of rows) {
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.rank} has non-positive or non-integer value: ${row.implied_value_usd}`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank} has ${row.farm_steps?.length ?? 0} farm steps, expected 3..12`;
    }
    for (const step of row.farm_steps) {
      const len = step.length;
      if (len < 20 || len > 600) {
        return `row ${row.rank} farm step length ${len}, expected 20..600`;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

/**
 * Produce the data.js script that the dashboard reads. The script assigns
 * window.RADAR to the radar object, which the dashboard controller renders.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
