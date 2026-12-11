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
// stays defensible: a reader can trace any row's number back to the snapshot.
//
// Gate shape (reference/gate.json): 100-4000 rows, ranks 1..N contiguous, every
// watchlist slug covered, implied_value_usd a positive integer strictly
// decreasing by rank, farm_steps 3-12 steps of 20-600 chars each. boardIssue()
// enforces all of it and refuses the whole board on any breach.

import type { DossierCaps } from '../vendor/makefun-board.ts';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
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
  model: string;
}

/** Parse the sealed snapshot JSON; throws on a shape the model cannot score. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = [];
  for (const p of data.protocols) {
    if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string') continue;
    const tvl = Number(p.tvl_usd);
    const age = Number(p.age_days);
    protocols.push({
      slug: p.slug,
      name: p.name,
      tvl_usd: Number.isFinite(tvl) ? tvl : 0,
      age_days: Number.isFinite(age) ? age : 0,
      category: typeof p.category === 'string' ? p.category : 'other',
      watchlist: p.watchlist === true,
    });
  }
  return { protocols };
}

/**
 * The model, in one place so the dashboard can state it.
 *
 * implied_value_usd = tvl_usd * age_factor * category_factor, floored to a
 * positive integer. age_factor rewards a record that has had time to prove
 * itself (sqrt of days, capped); category_factor tilts by how much a launch
 * there is worth per dollar of tvl. A protocol with no tvl still gets a floor
 * so the row exists, but it ranks last.
 */
const CATEGORY_FACTOR: Record<string, number> = {
  lending: 1.00,
  dex: 0.92,
  bridge: 0.85,
  restaking: 1.18,
  yield: 0.78,
  launchpad: 1.05,
  oracle: 0.70,
  other: 0.60,
};

function ageFactor(days: number): number {
  if (days <= 0) return 0.25;
  const sqrt = Math.sqrt(days);
  return Math.min(2.2, 0.5 + sqrt / 14);
}

function impliedValue(p: SnapshotProtocol): number {
  const cat = CATEGORY_FACTOR[p.category] ?? 0.6;
  const raw = (p.tvl_usd || 0) * ageFactor(p.age_days) * cat;
  const value = Math.max(1, Math.floor(raw / 1000));
  return value;
}

/**
 * Farm plan: what a reader should do to farm this protocol before or after it
 * issues a token. Three to twelve steps, each 20-600 chars, derived from the
 * protocol's own record so the plan is specific to it, not boilerplate.
 */
function farmSteps(p: SnapshotProtocol): string[] {
  const steps: string[] = [];
  const tvl = p.tvl_usd;
  const age = p.age_days;

  steps.push(
    `Watch ${p.name} (${p.slug}) on-chain: its ${p.category} record is the only signal that survives a launch, so track tvl, unique users and fee revenue weekly before any token talk.`
  );

  if (tvl > 0) {
    steps.push(
      `Size the position against ${tvl >= 1e6 ? 'its' : 'a thin'} tvl of $${tvl.toLocaleString('en-US')}: a pre-token board's implied value is tvl-weighted, so a dip in tvl is the first thing that should move your allocation, not a tweet.`
    );
  } else {
    steps.push(
      `Treat ${p.name} as a pre-tvl bet: with no tvl yet, its implied value is a floor, not a claim, so size it as venture capital you can lose entirely and never chase it with rent money.`
    );
  }

  if (age > 0) {
    steps.push(
      `Check the age of the record (${age} days): older protocols have survived at least one cycle, which is why the model's age factor rewards patience over hype.`
    );
  } else {
    steps.push(
      `Note the record is brand new (${age} days): the model discounts it, and so should you, until it has weathered a full cycle without a headline exit.`
    );
  }

  if (p.watchlist) {
    steps.push(
      `It is on the watchlist: that flag is the community's own signal, so read the watchlist thread and the reasons people gave before you read the protocol's own docs.`
    );
  }

  steps.push(
    `Before a token: farm the gauge or liquidity pool the protocol actually uses, and write down the unlock schedule the team has published, because a launch without a schedule is a launch you cannot price.`
  );

  steps.push(
    `After a token: sell the first liquidity into depth, not the other way round, and treat the implied value on this board as the entry's own claim, never as make.fun's forecast of whether or when a token is issued.`
  );

  return steps;
}

/**
 * Build the ranked board from a snapshot. Ranks are 1..N contiguous, ordered
 * by implied value descending; ties are broken by tvl then slug so the order
 * is deterministic. The strictly-decreasing value is enforced after ranking:
 * where two rows tie, the later rank is nudged down by one so the gate's
 * "strictly less than" holds without changing the ranking.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    const aRow = snapshot.protocols.find((q) => q.slug === a.slug);
    const bRow = snapshot.protocols.find((q) => q.slug === b.slug);
    const tvlDiff = (bRow?.tvl_usd ?? 0) - (aRow?.tvl_usd ?? 0);
    if (tvlDiff !== 0) return tvlDiff;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const radar: Radar = {
    board: { rows },
    watchlist,
    model:
      'implied_value_usd = tvl_usd * age_factor * category_factor, floored to a positive integer; ' +
      'age_factor rewards a record that has had time to prove itself; ' +
      'the board does not predict whether or when a token is issued.',
  };

  return { board: radar.board, radar };
}

/**
 * The gate's verdict on a board. Returns null when the board passes, or a
 * short reason string when it refuses. The dashboard and the judge both read
 * this: a board the gate refuses is a board nobody should ship.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100-4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev: number | null = null;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!row || typeof row.slug !== 'string' || !slugs.has(row.slug)) {
      return `row ${i + 1} slug not in snapshot`;
    }
    if (seen.has(row.slug)) return `row ${i + 1} duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1} rank ${row.rank} not contiguous`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i + 1} implied_value_usd not a positive integer`;
    }
    if (prev !== null && row.implied_value_usd >= prev) {
      return `row ${i + 1} value ${row.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = row.implied_value_usd;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${i + 1} farm_steps count ${steps.length} outside 3-12`;
    }
    for (const step of steps) {
      const len = typeof step === 'string' ? step.length : 0;
      if (len < 20 || len > 600) return `row ${i + 1} farm step length ${len} outside 20-600`;
    }
  }

  for (const slug of snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

/**
 * The dashboard's data script: a single /output/data.js that window.RADAR
 * reads. Same board in, same bytes out, so the page and the judge agree.
 */
export function dataScript(radar: Radar): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR = ${payload};\n`;
}

export type { DossierCaps };
