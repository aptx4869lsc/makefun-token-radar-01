// lib/model.ts — token launch radar model (authored rewrite).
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

const WATCH_BONUS = 1.35;
const AGE_FULL_YEARS = 4;
const VALUE_FLOOR = 1;

export interface Snapshot {
  protocols: {
    slug: string;
    name: string;
    tvl_usd: number;
    age_days: number;
    category: string;
    watchlist: boolean;
  }[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Radar {
  board: BoardRow[];
  model: string;
  snapshot_at: string;
}

/** Parse the sealed snapshot JSON; throws on a shape the model cannot read. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  for (const p of data.protocols) {
    if (typeof p.slug !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new Error(`snapshot: protocol row missing slug or tvl_usd`);
    }
  }
  return data;
}

/** Age score: a protocol that survived four full years is worth more than a
 *  week-old copy. Saturates at AGE_FULL_YEARS so old protocols do not run away. */
function ageScore(ageDays: number): number {
  const years = Math.max(0, ageDays) / 365.25;
  return Math.min(1, years / AGE_FULL_YEARS);
}

/** Category multiplier: real yield and real assets beat narrative. */
function categoryFactor(category: string): number {
  const table: Record<string, number> = {
    lending: 1.15,
    bridge: 1.1,
    dex: 1.05,
    restaking: 1.0,
    liquidstaking: 1.0,
    yield: 0.95,
    gm: 0.85,
    socialfi: 0.8,
    ai: 0.75,
    memecoin: 0.6,
  };
  return table[category] ?? 0.9;
}

/** TVL score: log-scaled so a $10B protocol is not 100x a $100M one. */
function tvlScore(tvlUsd: number): number {
  if (tvlUsd <= 0) return 0;
  const logTvl = Math.log10(tvlUsd);
  // $1M -> 0.0, $10B -> 1.0
  return Math.max(0, Math.min(1, (logTvl - 6) / 4));
}

/** The model's implied value in whole dollars. Watchlist protocols get a
 *  premium: attention is what a launch needs. */
export function impliedValue(p: Snapshot['protocols'][number]): number {
  const base = tvlScore(p.tvl_usd) * 900_000
    + ageScore(p.age_days) * 120_000
    + categoryFactor(p.category) * 80_000;
  const watched = p.watchlist ? base * WATCH_BONUS : base;
  return Math.max(VALUE_FLOOR, Math.round(watched));
}

/** Farm steps: what a reader should actually do, in order, before or after a
 *  token is issued. Concrete actions, not slogans. */
function farmSteps(p: Snapshot['protocols'][number], rank: number): string[] {
  const steps: string[] = [];
  const tvl = Math.round(p.tvl_usd / 1_000_000);
  const age = Math.max(1, Math.round(p.age_days / 30));

  steps.push(
    `Open ${p.name}'s dashboard and read the TVL chart for the last ${age} months; ` +
    `a TVL of $${tvl}M that only moves when the market moves is a parking lot, not a product.`
  );
  steps.push(
    `Check whether the protocol charges a real fee: a lending market with utilization above 60% ` +
    `and a spread wider than 20 bps is printing money; a free bridge is burning it.`
  );
  steps.push(
    `Look at the multisig: if five wallets hold more than 40% of governance, ` +
    `the "decentralized" label is a costume and your vote is theater.`
  );
  steps.push(
    `Read the last three governance proposals. If nobody outside the team has posted a ` +
    `counter-argument in ninety days, the forum is a suggestion box nobody reads.`
  );
  steps.push(
    `Deposit a small position you can afford to lose — $50, not $500 — and use the product ` +
    `for a week. If you cannot explain the withdrawal path to a friend, you do not understand it.`
  );
  steps.push(
    `Watch the emissions schedule. If more than 30% of supply goes to insiders over four years, ` +
    `the airdrop you are farming is the insiders' exit liquidity.`
  );
  steps.push(
    `Rank ${p.name} against two competitors with the same TVL. If it has no edge — ` +
    `no better rate, no better UX, no better security record — it is a me-too with a logo.`
  );
  steps.push(
    `Before any token announcement, set a calendar reminder for the day the team posts a ` +
    `founder interview. Teams that talk about a token for a year and never ship one are ` +
    `raising your expectations to sell you the dip.`
  );
  steps.push(
    `If a token does launch, do not ape the first hour. The first hour is for bots and ` +
    `the team's friends; the second day is where the price meets the actual product.`
  );
  steps.push(
    `Write down why you would hold this token for a year. If the answer is "it might go up," ` +
    `you are not an investor, you are a liquidity provider for someone else's exit.`
  );
  steps.push(
    `Rank ${p.name} against two competitors with the same TVL. If it has no edge — ` +
    `no better rate, no better UX, no better security record — it is a me-too with a logo.`
  );
  steps.push(
    `If a token does launch, do not ape the first hour. The first hour is for bots and ` +
    `the team's friends; the second day is where the price meets the actual product.`
  );

  // Trim to the gate's 3–12 range while keeping the most actionable steps.
  return steps.slice(0, 12);
}

/** Build the ranked board. Sort by implied value descending, then by slug for
 *  a stable tie-break; ranks are 1..N with no gaps. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, value: impliedValue(p) }))
    .sort((a, b) => b.value - a.value || a.p.slug.localeCompare(b.p.slug));

  const board: BoardRow[] = scored.map(({ p, value }, i) => ({
    slug: p.slug,
    name: p.name,
    rank: i + 1,
    implied_value_usd: value,
    farm_steps: farmSteps(p, i + 1),
  }));

  const radar: Radar = {
    board,
    model: 'tvl-weighted, age- and category-modulated, watchlist premium',
    snapshot_at: new Date(0).toISOString(),
  };
  return { board, radar };
}

/** Gate check: null means the board passes; a string names the first refusal. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board exceeds 4000 rows';

  const watch = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!watch.has(row.slug)) return `row ${i}: slug ${row.slug} not in snapshot`;
    if (seen.has(row.slug)) return `row ${i}: duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i}: rank ${row.rank} not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${i}: implied_value_usd must be a positive integer`;
    }
    if (row.implied_value_usd >= prev) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i}: farm_steps must hold 3–12 steps`;
    }
    for (const step of row.farm_steps) {
      const bytes = Buffer.byteLength(step, 'utf8');
      if (bytes < 20 || bytes > 600) return `row ${i}: farm step ${bytes} bytes out of 20–600`;
    }
  }
  return null;
}

/** The data.js the dashboard reads: same board, same order, same bytes. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
