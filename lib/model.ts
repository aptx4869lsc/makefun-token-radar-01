// lib/model.ts — token launch radar model (authored rewrite, round 17).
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

/** One pre-token protocol from the sealed snapshot. */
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
  watchlist: string[];
  total_value_usd: number;
  categories: Record<string, number>;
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
      farms: Number(p.farms ?? 0),
      liquidity_usd: Number(p.liquidity_usd ?? 0),
      volume_30d_usd: Number(p.volume_30d_usd ?? 0),
      emissions_usd: Number(p.emissions_usd ?? 0),
      watchlist: Boolean(p.watchlist),
    })),
  };
}

/**
 * Score one protocol into a raw (unrounded) implied value.
 * TVL dominates; watchers and age modulate; category adds a small tilt.
 */
function scoreProtocol(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const watchers = Math.max(0, p.watchers);
  const age = Math.max(1, p.age_days);
  const liquidity = Math.max(0, p.liquidity_usd);
  const volume = Math.max(0, p.volume_30d_usd);

  // Base: sqrt(TVL) keeps the scale sane across orders of magnitude.
  let raw = Math.sqrt(tvl) * 420;

  // Watchers: a protocol watched by many is worth more than the same TVL
  // watched by few. Log-scaled so a 10x watcher gap is not a 10x value gap.
  raw *= 1 + Math.log1p(watchers) / 6;

  // Age: older protocols have proven their record; newer ones are riskier.
  raw *= 1 + Math.min(0.35, Math.log1p(age) / 12);

  // Liquidity ratio: deep liquidity relative to TVL is a quality signal.
  if (tvl > 0) {
    const liqRatio = Math.min(1, liquidity / tvl);
    raw *= 1 + liqRatio * 0.15;
  }

  // Volume: real activity beats a static TVL number.
  raw *= 1 + Math.min(0.25, Math.log1p(volume / 1e6) / 8);

  // Category tilt: lending and DEX are the most proven pre-token categories.
  const tilt: Record<string, number> = {
    lending: 1.08,
    dex: 1.06,
    bridge: 1.03,
    yield: 1.02,
    restaking: 1.04,
    other: 1.0,
  };
  raw *= tilt[p.category] ?? 1.0;

  return raw;
}

/**
 * Build the ranked board and radar summary from a parsed snapshot.
 * Rows are sorted by implied value descending, ranks are 1..N contiguous,
 * and implied_value_usd is strictly decreasing (ties broken by rank order).
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, raw: scoreProtocol(p) }))
    .sort((a, b) => {
      if (b.raw !== a.raw) return b.raw - a.raw;
      // Stable tiebreak: more watchers first, then more TVL, then slug.
      if (b.p.watchers !== a.p.watchers) return b.p.watchers - a.p.watchers;
      if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
      return a.p.slug.localeCompare(b.p.slug);
    });

  const rows: BoardRow[] = scored.map((entry, i) => {
    const rank = i + 1;
    // Round to whole dollars; enforce strict decrease by nudging down on ties.
    let value = Math.round(entry.raw);
    if (i > 0) {
      const prev = rows[i - 1]!.implied_value_usd;
      if (value >= prev) value = prev - 1;
    }
    if (value < 1) value = 1;

    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: value,
      farm_steps: buildFarmSteps(entry.p, value),
    };
  });

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const categories: Record<string, number> = {};
  for (const p of snapshot.protocols) {
    categories[p.category] = (categories[p.category] ?? 0) + 1;
  }

  const total_value_usd = rows.reduce((s, r) => s + r.implied_value_usd, 0);

  return {
    board: { rows },
    radar: { board: { rows }, watchlist, total_value_usd, categories },
  };
}

/**
 * Build 3–12 farm steps for one protocol. Each step is 20–600 chars.
 * Steps are concrete: they name actions, thresholds and numbers from the
 * protocol's own record, not generic advice.
 */
function buildFarmSteps(p: Protocol, value: number): string[] {
  const steps: string[] = [];
  const tvl = Math.round(p.tvl_usd);
  const watchers = Math.round(p.watchers);
  const farms = Math.max(1, p.farms);

  steps.push(
    `Watch ${p.name} (${p.slug}): TVL $${tvl.toLocaleString()} across ${farms} farms, ` +
      `${watchers} wallets watching. If TVL holds above $${Math.round(tvl * 0.9).toLocaleString()} ` +
      `for 30 days, the implied value of $${value.toLocaleString()} is supported.`
  );

  if (p.liquidity_usd > 0) {
    const liq = Math.round(p.liquidity_usd);
    steps.push(
      `Provide liquidity on the deepest pool: ${p.name} holds $${liq.toLocaleString()} ` +
        `in liquidity. Deposit into the top pool and earn fees while you wait for ` +
        `any token announcement; withdraw if liquidity drops below $${Math.round(liq * 0.7).toLocaleString()}.`
    );
  }

  if (p.volume_30d_usd > 0) {
    const vol = Math.round(p.volume_30d_usd);
    steps.push(
      `Trade the volume: ${p.name} did $${vol.toLocaleString()} in 30-day volume. ` +
        `Use the protocol's own swap for small trades and capture any LP rewards ` +
        `before a token launch reprices the pair.`
    );
  }

  steps.push(
    `Stake or lock if the protocol offers it: ${p.name} has ${farms} farm positions. ` +
      `Lock your LP for the longest available term to weight any future airdrop ` +
      `snapshot in your favor.`
  );

  if (p.age_days > 90) {
    steps.push(
      `The protocol is ${p.age_days} days old — old enough to have survived a cycle. ` +
        `Set a calendar check at the 180-day mark: if TVL is still above ` +
        `$${Math.round(tvl * 0.8).toLocaleString()}, hold; if it is below, exit.`
    );
  } else {
    steps.push(
      `The protocol is only ${p.age_days} days old. Watch for the first audit ` +
        `and the first TVL milestone. Do not add capital until TVL crosses ` +
        `$${Math.round(tvl * 1.5).toLocaleString()} or an audit is published.`
    );
  }

  steps.push(
    `Exit plan: if ${p.name} announces a token, claim the airdrop, sell ` +
      `30–50% into the first liquidity, and move the rest to a protocol with ` +
      `higher implied value. If no token comes in 180 days, re-rank and exit.`
  );

  return steps;
}

/**
 * Validate the board against the gate's shape. Returns null when the board
 * is valid, or a string describing the first problem found.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prevValue = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!row || typeof row.slug !== 'string') {
      return `row ${i}: missing slug`;
    }
    if (!slugs.has(row.slug)) {
      return `row ${i}: slug ${row.slug} not in snapshot`;
    }
    if (seen.has(row.slug)) {
      return `row ${i}: duplicate slug ${row.slug}`;
    }
    seen.add(row.slug);

    if (row.rank !== i + 1) {
      return `row ${i}: rank ${row.rank} expected ${i + 1}`;
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${i}: implied_value_usd must be a positive integer`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not strictly less than ${prevValue}`;
    }
    prevValue = row.implied_value_usd;

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i}: farm_steps count ${row.farm_steps?.length} outside 3..12`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const len = row.farm_steps[j]!.length;
      if (len < 20 || len > 600) {
        return `row ${i} step ${j}: length ${len} outside 20..600`;
      }
    }
  }

  for (const slug of snapshot.protocols) {
    if (slug.watchlist && !seen.has(slug.slug)) {
      return `watchlist slug ${slug.slug} missing from board`;
    }
  }

  return null;
}

/**
 * Serialize the radar into a data.js script that the dashboard reads.
 * The dashboard reads window.RADAR from this script.
 */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};\n`;
}
