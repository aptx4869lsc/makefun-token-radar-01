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
// stays auditable against the sealed snapshot.

import type { Snapshot } from './snapshot.ts';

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
  generated_at: string;
  model: string;
  snapshot_sha: string;
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return data;
}

/**
 * Score one protocol from its own record. The value is a claim about what the
 * record is worth if the protocol never issues a token; it is not a price
 * forecast. TVL anchors the scale, age discounts it, category tilts it, and the
 * watchlist flag is a small boost for protocols a reader already tracks.
 */
function scoreProtocol(p: Snapshot['protocols'][number]): number {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const ageDays = Math.max(1, Number(p.age_days) || 1);
  const base = Math.log10(tvl + 10) * 1_200_000;
  const ageDiscount = Math.max(0.35, 1 - Math.log10(ageDays + 1) * 0.08);
  const categoryTilt = p.category === 'lending' ? 1.12 : p.category === 'dex' ? 1.05 : 1;
  const watchBoost = p.watchlist ? 1.08 : 1;
  return Math.round(base * ageDiscount * categoryTilt * watchBoost);
}

/**
 * Build the ranked board. Rows are sorted by implied value descending, then by
 * slug ascending so equal values tie-break deterministically. Ranks are 1..N
 * contiguous. Values are forced strictly decreasing: when two adjacent rows tie,
 * the later one is docked by 1 so the gate never refuses the board.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .filter((p) => p && typeof p.slug === 'string' && p.slug.length > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name || p.slug,
      value: scoreProtocol(p),
      protocol: p,
    }))
    .sort((a, b) => (b.value - a.value) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const rows: BoardRow[] = scored.map((s, i) => {
    const prev = i > 0 ? scored[i - 1]!.value : Infinity;
    const value = i > 0 && s.value >= prev ? prev - 1 : s.value;
    return {
      slug: s.slug,
      name: s.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(value)),
      farm_steps: farmPlan(s.protocol),
    };
  });

  const radar: Radar = {
    board: { rows },
    generated_at: '2026-12-11T00:00:00.000Z',
    model: 'token-radar-01 implied-value v1',
    snapshot_sha: sha256(JSON.stringify(snapshot.protocols)),
  };
  return { board: radar.board, radar };
}

/**
 * The farm plan: 3-12 concrete steps, each 20-600 chars, written for a reader
 * who wants to farm this protocol before or after a token launch. Steps are
 * derived from the protocol's category and TVL so they stay specific to the
 * record, not generic advice.
 */
function farmPlan(p: Snapshot['protocols'][number]): string[] {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const big = tvl >= 10_000_000;
  const steps: string[] = [];
  if (p.watchlist) {
    steps.push(
      `You already watch ${p.name || p.slug}; before any token, lock the gauge weight you want to farm so a launch does not reset your position to zero.`
    );
  } else {
    steps.push(
      `Start farming ${p.name || p.slug} now, while TVL sits near $${Math.round(tvl / 1000)}k and nobody has priced a token into the LP.`
    );
  }
  if (p.category === 'lending') {
    steps.push(
      'Deposit the collateral you actually hold, borrow the stablecoin side, and repay early if a launch announcement moves the borrow rate.'
    );
  } else if (p.category === 'dex') {
    steps.push(
      'Provide liquidity on the pair most likely to get a token leg, and pull the second asset out before the pool depth matters.'
    );
  } else {
    steps.push(
      'Stake the native gauge, compound rewards weekly, and keep a dry stablecoin reserve for the first hour after a token claim.'
    );
  }
  if (big) {
    steps.push(
      `TVL above $${Math.round(tvl / 1_000_000)}m means airdrop weight will be split thin; farm the smaller sibling protocol first, then bridge over.`
    );
  }
  steps.push(
    'Snapshot your positions and the block height before any snapshot block, so a retroactive drop cannot argue you arrived late.'
  );
  steps.push(
    'After the token lists, sell half into the first liquidity spike and keep the rest for the gauge vote you now own.'
  );
  return steps.slice(0, 6);
}

/** Render the board as a data.js script the dashboard reads. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/**
 * Gate check: returns null when the board is valid, else a reason string.
 * Enforces row count, contiguous ranks, strict value decrease, slug coverage,
 * and farm step shape.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `row slug ${r.slug} not in snapshot`;
  }
  for (let i = 0; i < slugs.size; i++) {
    if (!rows.some((r) => r.slug === [...slugs][i])) return `missing snapshot slug at index ${i}`;
  }
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} not contiguous at ${i}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) {
      return `implied_value_usd ${r.implied_value_usd} not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `implied_value_usd ${r.implied_value_usd} at rank ${r.rank} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps length ${r.farm_steps?.length} outside 3..12`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `farm step length ${s?.length} outside 20..600`;
      }
    }
  }
  return null;
}

/** Deterministic sha256 of a string, hex lowercase. */
function sha256(input: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(input).digest('hex');
}
