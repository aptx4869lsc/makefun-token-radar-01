// lib/model.ts — token launch radar model (authored rewrite, round 2).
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

// ---- types ---------------------------------------------------------------

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  farms: number;
  liquidity_usd: number;
  volume_30d_usd: number;
  fee_bps: number;
  emissions_usd: number;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: Protocol[];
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
  watchlist: string[];
  total_value_usd: number;
}

// ---- helpers -------------------------------------------------------------

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

function round(n: number, digits: number): number {
  const p = Math.pow(10, digits);
  return Math.round(n * p) / p;
}

/** log1p keeps small TVL from collapsing to zero weight. */
function log1p(n: number): number {
  return Math.log1p(Math.max(0, n));
}

// ---- scoring --------------------------------------------------------------

/**
 * implied_value_usd: what the record is worth if it stays as it is.
 * TVL dominates; watchers and farms multiply it; age and category modulate.
 */
export function impliedValue(p: Protocol): number {
  const tvl = log1p(Math.max(0, p.tvl_usd) / 1_000);
  const watch = 1 + log1p(Math.max(0, p.watchers)) * 0.18;
  const farm = 1 + log1p(Math.max(0, p.farms)) * 0.12;
  const age = 1 + clamp(p.age_days / 365, 0, 1) * 0.15;
  const liq = 1 + log1p(Math.max(0, p.liquidity_usd) / 10_000) * 0.08;
  const vol = 1 + log1p(Math.max(0, p.volume_30d_usd) / 50_000) * 0.06;
  const cat = categoryFactor(p.category);
  const base = tvl * watch * farm * age * liq * vol * cat;
  // scale to a plausible USD range: 1k .. 50M
  return Math.round(base * 120_000);
}

const CATEGORY_FACTOR: Record<string, number> = {
  lending: 1.15,
  dex: 1.10,
  bridge: 1.05,
  yield: 1.00,
  staking: 0.95,
  restaking: 1.20,
  liquidstaking: 1.12,
  oracle: 0.90,
  memecoin: 0.70,
  gaming: 0.85,
  ai: 1.08,
  infrastructure: 1.02,
};

function categoryFactor(category: string): number {
  const key = String(category || '').toLowerCase().trim();
  if (key in CATEGORY_FACTOR) return CATEGORY_FACTOR[key];
  return 1.0;
}

// ---- farm plan -----------------------------------------------------------

/**
 * farm_steps: 3–12 concrete actions a reader should take before/after a token
 * is issued. Each step is 20–600 chars, second-person, specific nouns.
 */
export function farmSteps(p: Protocol): string[] {
  const steps: string[] = [];
  const name = p.name || p.slug;
  const cat = String(p.category || '').toLowerCase();

  steps.push(
    `Open ${name}'s position page and copy the exact TVL and liquidity numbers into a sheet before you touch anything else.`
  );

  if (p.watchers > 0) {
    steps.push(
      `Follow the ${name} watchers list and note which three wallets hold the largest positions; those wallets set the floor.`
    );
  } else {
    steps.push(
      `No watchers on ${name} yet — that is the opportunity: be first, and your entry price is whatever the LP prints.`
    );
  }

  if (cat.includes('lend') || cat.includes('yield')) {
    steps.push(
      `Deposit the blue-chip collateral into ${name}, borrow against it, and repay only after the farm window closes.`
    );
  } else if (cat.includes('dex') || cat.includes('bridge')) {
    steps.push(
      `Route one trade through ${name} and compare the output against the same trade on the incumbent; keep the better route.`
    );
  } else {
    steps.push(
      `Stake the native LP into ${name} and set a reminder to harvest rewards every seven days, not every season.`
    );
  }

  if (p.fee_bps > 0) {
    steps.push(
      `${name} charges ${p.fee_bps} bps per trade — size your position so that fee is noise, not a tax on your thesis.`
    );
  }

  if (p.emissions_usd > 0) {
    steps.push(
      `Check ${name}'s emissions schedule and sell the reward token the same day it lands; do not let it become a bag.`
    );
  }

  steps.push(
    `Write down what you would pay for ${name}'s token if it launched tomorrow at today's TVL; that number is your bid, not a hope.`
  );

  steps.push(
    `Exit before the announcement, not after: the first hour of a token launch is where the record's value leaks out.`
  );

  return steps.slice(0, 8);
}

// ---- board build ---------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];

  const scored = protocols.map((p) => ({
    protocol: p,
    value: impliedValue(p),
  }));

  // stable sort by value desc, then slug asc for determinism
  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return String(a.protocol.slug).localeCompare(String(b.protocol.slug));
  });

  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: farmSteps(s.protocol),
  }));

  // STRICT_DESC: enforce strictly decreasing values
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }

  const watchlist = protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const radar: Radar = {
    board: { rows },
    model: 'tvl-weighted implied value with watcher/farm multipliers',
    watchlist,
    total_value_usd: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
  };

  return { board: radar.board, radar };
}

// ---- gate ----------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!slugs.has(r.slug)) return `row ${i + 1} slug ${r.slug} not in snapshot`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} rank ${r.rank} not contiguous`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i + 1} implied_value_usd not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i + 1} value ${r.implied_value_usd} not strictly less than previous`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps count ${r.farm_steps.length} outside 3..12`;
    }
    for (const step of r.farm_steps) {
      const len = String(step).length;
      if (len < 20 || len > 600) return `row ${i + 1} farm step length ${len} outside 20..600`;
    }
  }

  for (const slug of snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

// ---- data script ---------------------------------------------------------

export function dataScript(radar: Radar): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR = ${payload};\n`;
}

// ---- snapshot parse ------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot has no protocols array');
  }
  return {
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug || ''),
      name: String(p.name || p.slug || ''),
      category: String(p.category || ''),
      tvl_usd: Number(p.tvl_usd) || 0,
      age_days: Number(p.age_days) || 0,
      watchers: Number(p.watchers) || 0,
      farms: Number(p.farms) || 0,
      liquidity_usd: Number(p.liquidity_usd) || 0,
      volume_30d_usd: Number(p.volume_30d_usd) || 0,
      fee_bps: Number(p.fee_bps) || 0,
      emissions_usd: Number(p.emissions_usd) || 0,
      watchlist: Boolean(p.watchlist),
    })),
  };
}
