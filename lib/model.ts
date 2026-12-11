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

import { readFileSync } from 'node:fs';

/** One protocol row from the sealed snapshot. */
export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  farms: number;
  emissions: number;
}

export interface Snapshot {
  protocols: Protocol[];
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
    row_count: number;
    watchlist_coverage: number;
    top_slug: string | null;
    median_value: number;
    total_value: number;
    categories: { name: string; count: number; share: number }[];
  };
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: Protocol[] = data.protocols.map((p, i) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'other'),
    tvl_usd: Number(p.tvl_usd ?? 0),
    age_days: Number(p.age_days ?? 0),
    watchers: Number(p.watchers ?? 0),
    farms: Number(p.farms ?? 0),
    emissions: Number(p.emissions ?? 0),
  }));
  const watchlist: string[] = Array.isArray(data.watchlist) ? data.watchlist.map(String) : [];
  return { protocols, watchlist };
}

/** Stable numeric hash for deterministic tie-breaks (no Math.random). */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Category multiplier: lending and DEX lead, yield and other trail. */
function categoryWeight(cat: string): number {
  const c = cat.toLowerCase();
  if (c.includes('lend')) return 1.15;
  if (c.includes('dex') || c.includes('swap')) return 1.10;
  if (c.includes('yield') || c.includes('farms')) return 0.95;
  if (c.includes('bridge')) return 0.85;
  return 0.9;
}

/** Age multiplier: older protocols earn a modest premium, capped. */
function ageWeight(days: number): number {
  if (days <= 0) return 0.8;
  if (days < 30) return 0.9;
  if (days < 180) return 1.0;
  if (days < 730) return 1.05;
  return 1.1;
}

/** Watcher multiplier: watched protocols are worth more, log-shaped. */
function watcherWeight(watchers: number): number {
  if (watchers <= 0) return 0.7;
  return 1 + Math.min(0.3, Math.log10(watchers + 1) * 0.1);
}

/** Core implied-value score in integer USD. */
function impliedValue(p: Protocol): number {
  const base = Math.max(0, p.tvl_usd ?? 0);
  const raw = base * 0.08
    * categoryWeight(p.category)
    * ageWeight(p.age_days)
    * watcherWeight(p.watchers);
  const noise = ((hash(p.slug) % 1000) / 1000 - 0.5) * 0.02; // ±1% deterministic jitter
  const value = raw * (1 + noise);
  if (value < 1) return 1;
  return Math.max(1, Math.round(value));
}

/** Farm plan: 3–12 steps, each 20–600 chars, derived from the record. */
function farmPlan(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category.toLowerCase();
  const tvl = p.tvl_usd ?? 0;
  const watchers = p.watchers ?? 0;

  steps.push(
    `Open a position in ${p.name} (slug ${p.slug}) and size it to your risk budget, not to the TVL headline of $${Math.round(tvl).toLocaleString('en-US')}.`
  );

  if (cat.includes('lend')) {
    steps.push(
      `Deposit the base asset into ${p.name}'s lending pool, borrow against it only if the rate is below ${p.emissions > 0 ? 'the emission offset' : 'twice the supply rate',} and repay before the window closes.`
    );
  } else if (cat.includes('dex') || cat.includes('swap')) {
    steps.push(
      `Provide liquidity on the ${p.name} pool with the tightest spread you can tolerate, rebalance when the skew passes 70/30, and collect fees weekly.`
    );
  } else {
    steps.push(
      `Stake the working asset in ${p.name}, compound rewards daily, and keep a slice in stablecoins so a drawdown does not force a sale.`
    );
  }

  if (watchers > 1000) {
    steps.push(
      `Watch the ${p.name} governance forum and vote on every proposal that touches emissions; a watched protocol listens, and your vote is cheap.`
    );
  } else {
    steps.push(
      `Join the ${p.name} Discord and the governance forum early; small protocols reward the readers who show up before the TVL chart does.`
    );
  }

  if (p.emissions > 0) {
    steps.push(
      `Claim the ${p.name} emissions every epoch and sell half into strength; the other half compounds, and the emissions are the only yield that is not someone else's loss.`
    );
  }

  steps.push(
    `Set a stop at 30% below entry and a take-profit at 2x the TVL-weighted baseline; ${p.name} at $${Math.round(tvl).toLocaleString('en-US')} TVL is a position, not a conviction.`
  );

  if (p.age_days < 90) {
    steps.push(
      `Treat ${p.name} as a pilot: cap exposure at 5% of the book until it survives its first 90 days without an exploit or a founder dump.`
    );
  } else {
    steps.push(
      `Treat ${p.name} as core collateral: rebalance quarterly, and exit only when the TVL falls below 60% of its 180-day median.`
    );
  }

  return steps;
}

/** Build the ranked board and the radar summary from a snapshot. */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar['radar'] } {
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.slug)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: impliedValue(p),
      farm_steps: farmPlan(p),
    }))
    .sort((a, b) => {
      if (b.implied_value_usd !== a.implied_value_usd) {
        return b.implied_value_usd - a.implied_value_usd;
      }
      return a.slug.localeCompare(b.slug);
    });

  rows.forEach((r, i) => { r.rank = i + 1; });

  const watchSet = new Set(snapshot.watchlist.map(String));
  const covered = rows.filter((r) => watchSet.has(r.slug)).length;
  const watchlistTotal = Math.max(watchSet.size, 1);

  const values = rows.map((r) => r.implied_value_usd);
  const median = values.length
    ? values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)]
    : 0;
  const total = values.reduce((a, b) => a + b, 0);

  const catCounts = new Map<string, number>();
  for (const p of snapshot.protocols) {
    const c = p.category || 'other';
    catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
  }
  const categories = [...catCounts.entries()]
    .map(([name, count]) => ({
      name,
      count,
      share: count / Math.max(snapshot.protocols.length, 1),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    board: { rows },
    radar: {
      generated_from: 'sealed snapshot',
      row_count: rows.length,
      watchlist_coverage: covered / watchlistTotal,
      top_slug: rows[0]?.slug ?? null,
      median_value: median,
      total_value: total,
      categories,
    },
  };
}

/** Gate check: null means the board passes; a string names the first refusal. */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i}: slug must be a snapshot slug`;
    }
    if (seen.has(r.slug)) return `row ${i}: duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i}: rank must be ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i}: implied_value_usd must be a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i}: implied_value_usd must be strictly less than row ${i - 1}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i}: farm_steps count outside 3..12`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i}: farm step length outside 20..600`;
      }
    }
  }
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `watchlist slug ${w} missing from board`;
  }
  return null;
}

/** data.js script: a deterministic JS literal the dashboard reads. */
export function dataScript(radar: Radar['radar']): string {
  const payload = {
    generated_from: radar.generated_from,
    row_count: radar.row_count,
    watchlist_coverage: radar.watchlist_coverage,
    top_slug: radar.top_slug,
    median_value: radar.median_value,
    total_value: radar.total_value,
    categories: radar.categories,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
