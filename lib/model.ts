// lib/model.ts — token launch radar model (authored rewrite, round 12).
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

export interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
}

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  volume_30d_usd: number;
  fee_bps: number;
  liquidity_usd: number;
  tx_count: number;
  launch_token: boolean;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Radar {
  board: { rows: BoardRow[] };
  watchlist: string[];
  model: string;
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return {
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      age_days: Number(p.age_days ?? 0),
      watchers: Number(p.watchers ?? 0),
      volume_30d_usd: Number(p.volume_30d_usd ?? 0),
      fee_bps: Number(p.fee_bps ?? 0),
      liquidity_usd: Number(p.liquidity_usd ?? 0),
      tx_count: Number(p.tx_count ?? 0),
      launch_token: Boolean(p.launch_token ?? false),
    })),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist.map(String) : [],
  };
}

/** Category multiplier: some categories carry more pre-token optionality. */
function categoryFactor(category: string): number {
  const c = category.toLowerCase();
  if (c === 'lending' || c === 'perps') return 1.30;
  if (c === 'dex' || c === 'amm') return 1.18;
  if (c === 'bridge') return 1.08;
  if (c === 'yield' || c === 'liquid-staking') return 1.12;
  if (c === 'cdp' || c === 'synthetic') return 1.22;
  return 1.0;
}

/** Watcher multiplier: watched protocols are worth more than unwatched ones. */
function watcherFactor(watchers: number): number {
  if (watchers >= 5000) return 1.25;
  if (watchers >= 1000) return 1.15;
  if (watchers >= 200) return 1.08;
  if (watchers >= 50) return 1.03;
  return 1.0;
}

/** Age multiplier: older protocols with staying power are worth more. */
function ageFactor(ageDays: number): number {
  if (ageDays >= 730) return 1.20;
  if (ageDays >= 365) return 1.12;
  if (ageDays >= 180) return 1.06;
  if (ageDays >= 90) return 1.02;
  return 1.0;
}

/** Volume multiplier: real usage beyond TVL adds value. */
function volumeFactor(volume: number, tvl: number): number {
  if (tvl <= 0) return 1.0;
  const ratio = volume / tvl;
  if (ratio >= 2.0) return 1.18;
  if (ratio >= 1.0) return 1.10;
  if (ratio >= 0.5) return 1.05;
  if (ratio >= 0.1) return 1.02;
  return 1.0;
}

/** Fee multiplier: fee-bearing protocols are worth more pre-token. */
function feeFactor(feeBps: number): number {
  if (feeBps >= 50) return 1.15;
  if (feeBps >= 20) return 1.08;
  if (feeBps >= 5) return 1.04;
  return 1.0;
}

/** Liquidity multiplier: deep liquidity means the record is real. */
function liquidityFactor(liquidity: number, tvl: number): number {
  if (tvl <= 0) return 1.0;
  const ratio = liquidity / tvl;
  if (ratio >= 0.8) return 1.10;
  if (ratio >= 0.5) return 1.05;
  return 1.0;
}

/** Tx count multiplier: active user base adds optionality. */
function txFactor(txCount: number): number {
  if (txCount >= 100000) return 1.15;
  if (txCount >= 20000) return 1.10;
  if (txCount >= 5000) return 1.05;
  if (txCount >= 1000) return 1.02;
  return 1.0;
}

/**
 * Compute the implied value of a protocol's record if it stayed as it is.
 * TVL is the base; multipliers modulate it. The result is a positive integer.
 */
function impliedValue(p: Protocol): number {
  const base = Math.max(p.tvl_usd, 1);
  let v = base;
  v *= categoryFactor(p.category);
  v *= watcherFactor(p.watchers);
  v *= ageFactor(p.age_days);
  v *= volumeFactor(p.volume_30d_usd, p.tvl_usd);
  v *= feeFactor(p.fee_bps);
  v *= liquidityFactor(p.liquidity_usd, p.tvl_usd);
  v *= txFactor(p.tx_count);
  // Scale so the board reads in dollars, not raw TVL multiples.
  v = v * 0.35;
  const rounded = Math.max(Math.round(v), 1);
  return rounded;
}

/**
 * Build farm steps for a protocol: what a reader should do to farm it
 * before or after a token is issued. Steps are concrete, ordered, and
 * reference the protocol's own numbers.
 */
function buildFarmSteps(p: Protocol, value: number): string[] {
  const steps: string[] = [];
  const cat = p.category.toLowerCase();
  const tvl = p.tvl_usd;
  const watchers = p.watchers;

  steps.push(
    `Open ${p.name} on its dashboard and record the current TVL of $${formatNum(tvl)} and ${formatNum(p.watchers)} watchers — this is the baseline the implied value of $${formatNum(value)} is priced against.`
  );

  if (cat === 'lending' || cat === 'perps') {
    steps.push(
      `Deposit $${formatNum(Math.max(tvl * 0.01, 100))} into the highest-yielding ${cat} market on ${p.name} and stake the LP token if one exists; the fee flow of ${p.fee_bps} bps is what a future token would share.`
    );
  } else if (cat === 'dex' || cat === 'amm') {
    steps.push(
      `Add liquidity to the ${p.name} pool with the deepest volume — the one turning over at least $${formatNum(p.volume_30d_usd)} a month — and collect fees daily so the position compounds.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge $${formatNum(Math.max(tvl * 0.005, 50))} across ${p.name} and use the destination-side liquidity within 48 hours; bridge volume is the metric a token airdrop would weight most.`
    );
  } else if (cat === 'yield' || cat === 'liquid-staking') {
    steps.push(
      `Stake the native asset on ${p.name} and compound rewards weekly; the ${formatNum(p.tx_count)} lifetime transactions show the user base a token would need to reward.`
    );
  } else {
    steps.push(
      `Deposit $${formatNum(Math.max(tvl * 0.01, 100))} into ${p.name} and execute at least three transactions across two weeks; activity is the signal a future airdrop committee reads first.`
    );
  }

  steps.push(
    `Watch the ${p.name} governance forum and Discord for any mention of a token committee or emissions schedule; ${formatNum(watchers)} watchers means the signal moves the price before it moves the news.`
  );

  if (p.age_days >= 365) {
    steps.push(
      `Check whether ${p.name} has run a points program or retroactive drop before; protocols that have farmed their users once do it again, and ${Math.round(p.age_days / 30)} months of history is the proof.`
    );
  } else {
    steps.push(
      `Track ${p.name} on-chain for a new multisig or treasury address; a protocol ${Math.round(p.age_days / 30)} months old that suddenly creates a treasury is positioning for a token.`
    );
  }

  steps.push(
    `If ${p.name} announces a token, sell the first 30% into the liquidity gap and keep 70% for the 90-day emissions window; the implied value of $${formatNum(value)} is the floor, not the ceiling.`
  );

  return steps;
}

/** Format a number with thousands separators, no decimals for large values. */
function formatNum(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K';
  return String(Math.round(n));
}

/**
 * Build the ranked board and radar data from a snapshot.
 * Only pre-token protocols (launch_token === false) are scored.
 * Rows are sorted by implied value descending, rank is 1-based and contiguous.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const candidates = snapshot.protocols.filter((p) => !p.launch_token);

  const scored = candidates.map((p) => {
    const value = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name,
      implied_value_usd: value,
      farm_steps: buildFarmSteps(p, value),
      _p: p,
    };
  });

  // Sort by implied value descending; stable sort for determinism.
  scored.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug.localeCompare(b.slug);
  });

  // Enforce strict decrease: if two adjacent rows tie, decrement the later one.
  for (let i = 1; i < scored.length; i++) {
    if (scored[i].implied_value_usd >= scored[i - 1].implied_value_usd) {
      scored[i].implied_value_usd = scored[i - 1].implied_value_usd - 1;
    }
  }

  // Ensure all values are positive integers.
  for (const row of scored) {
    if (row.implied_value_usd < 1) row.implied_value_usd = 1;
  }

  const rows: BoardRow[] = scored.map((row, i) => ({
    slug: row.slug,
    name: row.name,
    rank: i + 1,
    implied_value_usd: row.implied_value_usd,
    farm_steps: row.farm_steps,
  }));

  return {
    board: { rows },
    watchlist: snapshot.watchlist,
    model: 'tvl-weighted with category, watcher, age, volume, fee, liquidity and tx multipliers; 0.35 scale factor',
  };
}

/**
 * Validate the board against the gate's shape requirements.
 * Returns null if the board is valid, or an error string.
 */
export function boardIssue(board: { rows: BoardRow[] }, snapshot: Snapshot): string | null {
  if (!board || !Array.isArray(board.rows)) return 'board has no rows array';
  const rows = board.rows;
  if (rows.length < 1) return 'board has no rows';
  if (rows.length > 4000) return `board has ${rows.length} rows, max 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watchSet = new Set(snapshot.watchlist);

  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.slug || !slugs.has(row.slug)) return `row ${i}: slug "${row.slug}" not in snapshot`;
    if (!row.name) return `row ${i}: missing name`;
    if (row.rank !== i + 1) return `row ${i}: rank ${row.rank} expected ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${i}: implied_value_usd must be a positive integer, got ${row.implied_value_usd}`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not strictly less than previous ${prevValue}`;
    }
    prevValue = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i}: farm_steps must have 3-12 steps, got ${row.farm_steps?.length ?? 0}`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const step = row.farm_steps[j];
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `row ${i} step ${j}: length ${step?.length ?? 0} outside 20-600`;
      }
    }
  }

  // Watchlist coverage: every watchlist slug must appear on the board.
  const boardSlugs = new Set(rows.map((r) => r.slug));
  for (const slug of watchSet) {
    if (!boardSlugs.has(slug)) return `watchlist slug "${slug}" not on board`;
  }

  return null;
}

/**
 * Generate the data.js script that the dashboard reads.
 * Assigns window.RADAR with the board, watchlist, and model description.
 */
export function dataScript(radar: Radar): string {
  return [
    '// Auto-generated by main.ts from the ranked board. Do not edit by hand.',
    'window.RADAR = ' + JSON.stringify(radar) + ';',
  ].join('\n');
}
