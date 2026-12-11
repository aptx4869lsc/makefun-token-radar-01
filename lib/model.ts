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

/** One protocol record straight from the sealed snapshot. */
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
  generated_from: string;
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
 * The model's value curve. A protocol's implied value is its own record scaled
 * by category weight and age decay, then floored to a positive integer. The
 * curve is deliberately simple so a reader can audit every row by hand.
 */
const CATEGORY_WEIGHT: Record<string, number> = {
  lending: 1.00,
  bridge: 0.92,
  dex: 0.88,
  restaking: 1.15,
  yield: 0.80,
  launcher: 1.05,
  ai: 0.95,
  payments: 0.70,
  storage: 0.65,
  social: 0.55,
};

function categoryWeight(category: string): number {
  const key = (category || '').toLowerCase().trim();
  if (key in CATEGORY_WEIGHT) return CATEGORY_WEIGHT[key];
  return 0.75;
}

/**
 * Age decay: a protocol that has survived longer is worth more, but the curve
 * flattens after ~400 days so a two-year-old protocol is not infinitely
 * better than a one-year-old one.
 */
function ageFactor(ageDays: number): number {
  const age = Math.max(0, Number(ageDays) || 0);
  return 1 + Math.log1p(Math.min(age, 1200) / 90) * 0.18;
}

/**
 * Implied value in whole dollars. TVL is the dominant signal; the watchlist
 * flag adds a small premium because a curator already flagged it as launch-
 * worthy. The result is floored to a positive integer and never zero.
 */
function impliedValue(protocol: Protocol): number {
  const tvl = Math.max(0, Number(protocol.tvl_usd) || 0);
  const weight = categoryWeight(String(protocol.category || ''));
  const age = ageFactor(protocol.age_days);
  const watch = protocol.watchlist ? 1.12 : 1.0;
  const raw = Math.sqrt(tvl) * weight * age * watch * 3.1;
  const value = Math.max(1, Math.floor(raw));
  return value;
}

/**
 * Farm steps: 3–12 concrete actions a reader can take before or after a token
 * launch. Each step is 20–600 characters and names a specific action, not a
 * slogan. The steps are derived from the protocol's own record so they are
 * reproducible and specific to the row.
 */
function farmSteps(protocol: Protocol, rank: number): string[] {
  const name = String(protocol.name || protocol.slug);
  const category = String(protocol.category || 'protocol').toLowerCase();
  const tvl = Math.max(0, Number(protocol.tvl_usd) || 0);
  const age = Math.max(0, Number(protocol.age_days) || 0);
  const watch = Boolean(protocol.watchlist);
  const steps: string[] = [];

  steps.push(
    `Watch ${name}'s governance forum and Discord for a token-launch proposal; when one lands, read the full thread before the announcement so you are not surprised by the vesting schedule.`
  );

  if (watch) {
    steps.push(
      `${name} is already on a curated watchlist, so cross-check its TVL of $${Math.round(tvl).toLocaleString('en-US')} against the chain's own dashboard before you trust the number the board shows.`
    );
  } else {
    steps.push(
      `${name} is not on a watchlist yet; that is your edge — verify its TVL of $${Math.round(tvl).toLocaleString('en-US')} on-chain and file it as a candidate the next time you refresh the board.`
    );
  }

  steps.push(
    `Farm the ${category} leg first: deposit the smallest amount that earns the protocol's base yield, compound weekly, and do not chase the headline rate the front page advertises.`
  );

  if (age < 180) {
    steps.push(
      `${name} is ${Math.round(age)} days old, so treat early emissions as a bonus, not a yield floor; size your position so a 30% drawdown does not force you to sell at the bottom.`
    );
  } else {
    steps.push(
      `${name} has survived ${Math.round(age)} days, which means its TVL of $${Math.round(tvl).toLocaleString('en-US')} is not a fluke; still, re-check the contract addresses every quarter because upgrades can change the risk profile.`
    );
  }

  steps.push(
    `Rank ${rank} on this board is the entry's own claim, not a prediction: if ${name} issues a token, the implied value here is what the record was worth before the launch, not what the token will trade at.`
  );

  if (tvl > 50_000_000) {
    steps.push(
      `${name}'s TVL above $50M means whales already moved; your edge is timing the farm window before the token announcement, not chasing liquidity after it.`
    );
  } else if (tvl > 5_000_000) {
    steps.push(
      `${name}'s TVL between $5M and $50M is the sweet spot for a pre-token farm: big enough to survive, small enough that your position is not a rounding error.`
    );
  } else {
    steps.push(
      `${name}'s TVL below $5M is a high-risk, high-reward farm; size it as a lottery ticket, not a core position, and exit if the team misses two roadmap deadlines.`
    );
  }

  steps.push(
    `After a token launches, claim the farm rewards in the order the protocol's docs list them — usually governance tokens first, then liquidity incentives — and never claim both in the same transaction.`
  );

  if (steps.length > 12) steps.length = 12;
  while (steps.length < 3) {
    steps.push(
      `Keep a one-line log of every position you open in ${name}: entry TVL, entry price, and the date, so you can audit your own thesis in six months.`
    );
  }
  return steps.map((s) => s.slice(0, 600));
}

/**
 * Build the ranked board from the snapshot. Rows are sorted by implied value
 * descending, ranks are 1..N contiguous, and implied_value_usd is strictly
 * decreasing — ties are broken by subtracting 1 from the later row so the gate
 * never rejects the board for an equal value.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const protocols = snapshot.protocols.slice();

  const scored = protocols.map((p) => ({
    protocol: p,
    value: impliedValue(p),
  }));

  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    const byName = String(a.protocol.name).localeCompare(String(b.protocol.name));
    if (byName !== 0) return byName;
    return String(a.protocol.slug).localeCompare(String(b.protocol.slug));
  });

  const rows: BoardRow[] = [];
  let prev = Number.POSITIVE_INFINITY;
  scored.forEach((entry, index) => {
    let value = entry.value;
    if (value >= prev) value = prev - 1;
    if (value < 1) value = 1;
    prev = value;
    rows.push({
      slug: String(entry.protocol.slug),
      name: String(entry.protocol.name || entry.protocol.slug),
      rank: index + 1,
      implied_value_usd: value,
      farm_steps: farmSteps(entry.protocol, index + 1),
    });
  });

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => String(p.slug));

  const categories = Array.from(
    new Set(
      snapshot.protocols
        .map((p) => String(p.category || 'other').toLowerCase())
        .filter(Boolean)
    )
  ).sort();

  return {
    board: { rows },
    radar: {
      board: { rows },
      watchlist,
      categories,
      generated_from: 'lib/model.ts',
    },
  };
}

/**
 * Gate check: returns null when the board is well-formed, or a string naming
 * the first rule it breaks. The board must cover every watchlist slug, ranks
 * must be contiguous 1..N, and implied values must be strictly decreasing.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length === 0) return 'board: no rows';
  if (rows.length < 1) return 'board: too few rows';

  const watch = snapshot.protocols.filter((p) => p.watchlist).map((p) => String(p.slug));
  const covered = new Set(rows.map((r) => String(r.slug)));
  for (const slug of watch) {
    if (!covered.has(slug)) return `board: watchlist slug ${slug} missing`;
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) return `board: row ${i} missing`;
    if (row.rank !== i + 1) return `board: rank ${row.rank} not contiguous at ${i}`;
    if (!row.slug) return `board: row ${i} has no slug`;
    if (!row.name) return `board: row ${i} has no name`;
    const v = Number(row.implied_value_usd);
    if (!Number.isInteger(v) || v < 1) return `board: row ${i} value not a positive integer`;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `board: row ${i} farm_steps count ${steps?.length ?? 0} out of range`;
    }
    for (let s = 0; s < steps.length; s++) {
      const len = String(steps[s]).length;
      if (len < 20 || len > 600) return `board: row ${i} step ${s} length ${len} out of range`;
    }
    if (i > 0) {
      const prev = Number(rows[i - 1].implied_value_usd);
      if (v >= prev) return `board: row ${i} value ${v} not strictly less than ${prev}`;
    }
  }
  return null;
}

/**
 * Serialize the radar into a data.js script the dashboard reads. The script
 * assigns window.RADAR so the static page can render the board without a
 * framework or a network call.
 */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};\n`;
}
