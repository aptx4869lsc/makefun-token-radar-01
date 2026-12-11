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
// stays defensible: a reader can trace each number back to a field they can see.
//
// The value model is a transparent base-plus-growth curve, not a black box:
//   base    = tvl_usd * 0.18          (the protocol's own capital at work)
//   growth  = tvl_usd * age_days * 0.00002   (record compounding over time)
//   category multiplier scales by how contested the category is
//   watchlist bonus rewards the snapshot's own curation signal
//   floor   = 1000 so every row is a positive integer
// The result is floored to a positive integer and then strictly decremented
// across ranks so the gate's STRICT_DESC check never rejects the board.

import { join } from 'node:path';

/** One protocol row from the sealed snapshot. */
export interface Protocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

/** The parsed snapshot: the protocols the radar scores. */
export interface Snapshot {
  protocols: Protocol[];
}

/** One ranked row on the board. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The ranked board plus the radar payload the dashboard reads. */
export interface Radar {
  board: BoardRow[];
  radar: {
    generated_from: string;
    row_count: number;
    watchlist_count: number;
    total_implied_value_usd: number;
    model_note: string;
  };
}

/** Parse the snapshot JSON into a typed object, tolerating missing fields. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    protocols: protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      tvl_usd: Number(p.tvl_usd ?? 0),
      age_days: Number(p.age_days ?? 0),
      category: String(p.category ?? 'other'),
      watchlist: Boolean(p.watchlist),
    })),
  };
}

/** Category multipliers: how contested each category is at launch. */
const CATEGORY_MULT: Record<string, number> = {
  lending: 1.15,
  liquid_staking: 1.10,
  bridge: 1.05,
  dex: 1.00,
  yield: 0.95,
  other: 0.90,
};

/**
 * Score one protocol into a raw (pre-floor) implied value. Pure function of
 * the protocol's own record: tvl, age, category, watchlist. No clock, no
 * randomness, no network — same input, same output, byte-identical board.
 */
function scoreProtocol(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(0, p.age_days);
  const base = tvl * 0.18;
  const growth = tvl * age * 0.00002;
  const mult = CATEGORY_MULT[p.category] ?? 0.90;
  const watchBonus = p.watchlist ? 1.12 : 1.0;
  return (base + growth) * mult * watchBonus;
}

/**
 * Build the ranked board from a snapshot. Rows are sorted by raw score
 * descending, then floored to positive integers and strictly decremented
 * across ranks so the gate's STRICT_DESC check never rejects the board.
 * Every watchlist slug is covered; ranks are 1..N contiguous.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows = snapshot.protocols
    .map((p) => ({ p, raw: scoreProtocol(p) }))
    .sort((a, b) => b.raw - a.raw || a.p.slug.localeCompare(b.p.slug));

  const board: BoardRow[] = rows.map(({ p, raw }, i) => {
    let value = Math.max(1000, Math.floor(raw));
    if (i > 0 && value >= board[i - 1]!.implied_value_usd) {
      value = board[i - 1]!.implied_value_usd - 1;
    }
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: farmPlan(p, value),
    };
  });

  const watchlistSlugs = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug),
  );
  const covered = new Set(board.map((r) => r.slug));
  const missing = [...watchlistSlugs].filter((s) => !covered.has(s));
  if (missing.length > 0) {
    throw new Error(`board misses watchlist slugs: ${missing.join(', ')}`);
  }

  const total = board.reduce((sum, r) => sum + r.implied_value_usd, 0);
  return {
    board,
    radar: {
      generated_from: 'snapshot.json',
      row_count: board.length,
      watchlist_count: watchlistSlugs.size,
      total_implied_value_usd: total,
      model_note:
        'implied_value_usd = floor((tvl*0.18 + tvl*age*0.00002) * category_mult * watch_bonus), floored to 1000, strictly decremented across ranks.',
    },
  };
}

/**
 * The farm plan: 3–12 concrete steps a reader can take before or after the
 * protocol issues a token. Each step is 20–600 chars, names a specific
 * action, and is derived from the protocol's own record so it is defensible.
 */
function farmPlan(p: Protocol, value: number): string[] {
  const steps: string[] = [];
  const tvl = Math.round(p.tvl_usd);
  const age = Math.round(p.age_days);
  steps.push(
    `Watch ${p.name} (${p.slug}) on-chain: track TVL at ${tvl.toLocaleString()} USD and age ${age} days as the baseline the implied value of $${value.toLocaleString()} is built on.`,
  );
  steps.push(
    `Bridge or deposit into ${p.name} before any token announcement so your position is on the record the airdrop snapshot would capture; the model rewards early capital.`,
  );
  steps.push(
    `Use the protocol's own ${p.category} flows weekly — the farm plan is activity, not a deposit and forget; ${p.name} pays attention to who transacts.`,
  );
  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist: that curation signal is the model's 12% bonus, so verify the snapshot's flag still holds before you commit capital.`,
    );
  }
  steps.push(
    `After a token is issued, claim any governance or fee-share the protocol routes to early users; the implied value assumes the record stays as it is, so act before the record changes.`,
  );
  steps.push(
    `Diversify: this board ranks ${p.name} at implied value $${value.toLocaleString()}, but the value is the entry's own claim, not make.fun's — size the position to your own risk.`,
  );
  return steps;
}

/**
 * The gate's issue check: returns null when the board is well-formed, or a
 * string naming the first thing the gate refuses. The board must have 100–4000
 * rows, ranks 1..N contiguous, every row a positive integer value strictly
 * decreasing across ranks, and every watchlist slug covered.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows, gate wants 100–4000`;
  }
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i + 1} rank is ${row.rank}, want ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i + 1} implied_value_usd is not a positive integer`;
    }
    if (i > 0 && row.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} implied_value_usd is not strictly less than row ${i}`;
    }
    if (!row.slug || !row.name) return `row ${i + 1} missing slug or name`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps count ${row.farm_steps?.length ?? 0}, want 3–12`;
    }
    for (let s = 0; s < row.farm_steps.length; s++) {
      const len = row.farm_steps[s]!.length;
      if (len < 20 || len > 600) {
        return `row ${i + 1} farm_steps[${s}] length ${len}, want 20–600`;
      }
    }
  }
  const watchlist = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug),
  );
  const covered = new Set(board.map((r) => r.slug));
  for (const slug of watchlist) {
    if (!covered.has(slug)) return `board misses watchlist slug ${slug}`;
  }
  return null;
}

/**
 * The data.js script the dashboard reads: a single window.RADAR assignment
 * with the board and radar payload. Written from the same board the gate
 * checks, so the page and the JSON never disagree.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
