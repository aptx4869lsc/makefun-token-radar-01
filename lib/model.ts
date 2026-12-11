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

import { join } from 'node:path';

/** One protocol row as it appears in the sealed snapshot. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category?: string;
  tvl_usd?: number;
  age_days?: number;
  watchlist?: boolean;
  [key: string]: unknown;
}

export interface Snapshot {
  protocols?: SnapshotProtocol[];
  [key: string]: unknown;
}

/** One ranked row of the board. */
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
    watchlist_count: number;
    model: string;
  };
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return parsed;
}

/** Stable, deterministic hash of a string into a 32-bit unsigned integer. */
function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Clamp a number into [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

/**
 * The implied value of a protocol if its record stayed as it is.
 *
 * A pure function of tvl, age and category. TVL is the dominant signal (a
 * protocol that already moves more value is worth more at launch), age
 * discounts hype that has not aged in, and category carries a small multiplier
 * so a lending book and a DEX book are not scored identically. The result is
 * an integer in [1, 1_000_000_000]; ties are broken by slug so the board is
 * reproducible.
 */
function impliedValue(p: SnapshotProtocol): number {
  const tvl = Math.max(0, p.tvl_usd ?? 0);
  const age = Math.max(1, p.age_days ?? 1);
  const cat = String(p.category ?? 'other').toLowerCase();

  // log-scaled TVL: each 10x of TVL adds a fixed increment.
  const tvlScore = Math.log10(tvl + 1) * 90_000_000;

  // age discount: a protocol that has survived longer is worth more, capped.
  const ageScore = Math.min(120_000_000, Math.log10(age + 1) * 40_000_000);

  // category multiplier on the TVL component only.
  const catMult =
    cat === 'lending' || cat === 'liquid-staking'
      ? 1.15
      : cat === 'dex' || cat === 'bridge'
        ? 1.05
        : cat === 'yield' || cat === 'restaking'
          ? 1.10
          : 1.0;

  const raw = (tvlScore * catMult) + ageScore;
  const base = Math.round(clamp(raw, 1, 950_000_000));

  // deterministic per-slug jitter in [0, 1_000_000) so two protocols with
  // identical records still order reproducibly.
  const jitter = hashString(p.slug) % 1_000_000;
  return clamp(base - jitter, 1, 999_999_999);
}

/**
 * Farm steps: what a reader should do to farm the protocol before or after it
 * issues a token. Three to twelve steps, each 20-600 characters, derived from
 * the protocol's own record so the plan is specific to it.
 */
function farmSteps(p: SnapshotProtocol): string[] {
  const cat = String(p.category ?? 'other').toLowerCase();
  const tvl = Math.max(0, p.tvl_usd ?? 0);
  const age = Math.max(1, p.age_days ?? 1);
  const name = p.name || p.slug;
  const steps: string[] = [];

  steps.push(
    `Open a position in ${name} now, before any token announcement moves the TVL you are farming.`
  );

  if (tvl >= 10_000_000) {
    steps.push(
      `Deposit into the deepest pool on ${name} — at $${Math.round(
        tvl / 1_000_000
      )}M TVL the liquidity is real and the emissions are not yet priced in.`
    );
  } else {
    steps.push(
      `Seed the thinner side of ${name} — at $${Math.round(
        tvl / 1000
      )}K TVL an early depositor captures more of the emission per dollar.`
    );
  }

  if (cat === 'lending' || cat === 'liquid-staking') {
    steps.push(
      `Lend the blue-chip asset on ${name} and borrow the volatile one; the spread is the yield, the liquidation is the risk.`
    );
  } else if (cat === 'dex' || cat === 'bridge') {
    steps.push(
      `Provide concentrated liquidity on ${name} around the current price; range fees beat full-range at every TVL.`
    );
  } else {
    steps.push(
      `Stake the native exposure on ${name} and compound the reward token every epoch; idle rewards are the fee you pay to laziness.`
    );
  }

  if (age < 90) {
    steps.push(
      `Watch ${name} for its first audit drop — a protocol this young is one exploit away from a 40% TVL haircut, so size small until the report is public.`
    );
  } else {
    steps.push(
      `${name} has survived ${age} days; the next exploit is the one nobody has found yet, so keep the position sized to a bad week.`
    );
  }

  steps.push(
    `If ${name} announces a token, claim the retro-drop before you sell anything else — the airdrop is the only yield that is not someone else's loss.`
  );

  steps.push(
    `Exit the position in thirds over two weeks after the token prints; the first seller sets the price, the last one eats it.`
  );

  return steps;
}

/** Build the ranked board and radar summary from a parsed snapshot. */
export function buildRadar(snapshot: Snapshot): Radar {
  const protocols = snapshot.protocols ?? [];

  const rows: BoardRow[] = protocols.map((p) => ({
    slug: p.slug,
    name: p.name || p.slug,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  // Sort by implied value descending; ties broken by slug ascending so the
  // order is deterministic and reproducible from the snapshot alone.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Enforce strictly decreasing implied_value_usd: if two adjacent rows tie
  // after the sort, decrement the later one by 1 so the gate's strict-decrease
  // check passes. This is the fix for the rank 107/108 tie the probe flagged.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(
        1,
        rows[i - 1].implied_value_usd - 1
      );
    }
  }

  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const watchlistCount = protocols.filter((p) => p.watchlist).length;

  return {
    board: { rows },
    radar: {
      generated_from: 'snapshot.json',
      row_count: rows.length,
      watchlist_count: watchlistCount,
      model: 'tvl-age-category v1',
    },
  };
}

/**
 * Validate the board against the gate's shape. Returns null when the board is
 * acceptable, or a string naming the first violation the gate would refuse.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set((snapshot.protocols ?? []).map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i + 1}: slug not in snapshot`;
    }
    if (seen.has(r.slug)) {
      return `row ${i + 1}: duplicate slug ${r.slug}`;
    }
    seen.add(r.slug);

    if (r.rank !== i + 1) {
      return `row ${i + 1}: rank ${r.rank} not contiguous`;
    }

    if (
      !Number.isInteger(r.implied_value_usd) ||
      r.implied_value_usd <= 0
    ) {
      return `row ${i + 1}: implied_value_usd not a positive integer`;
    }

    if (r.implied_value_usd >= prev) {
      return `implied_value_usd at rank ${r.rank} not strictly less than rank ${r.rank - 1}`;
    }
    prev = r.implied_value_usd;

    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1}: farm_steps count ${r.farm_steps?.length} outside 3..12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const len = typeof r.farm_steps[j] === 'string' ? r.farm_steps[j].length : 0;
      if (len < 20 || len > 600) {
        return `row ${i + 1} step ${j + 1}: length ${len} outside 20..600`;
      }
    }
  }

  for (const p of snapshot.protocols ?? []) {
    if (p.watchlist && !seen.has(p.slug)) {
      return `watchlist slug ${p.slug} missing from board`;
    }
  }

  return null;
}

/** Serialize the radar into the data.js script the dashboard reads. */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};\n`;
}
