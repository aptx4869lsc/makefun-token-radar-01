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

import { readFileSync } from 'node:fs';

/** One pre-token protocol as it appears in the sealed snapshot. */
export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  launches: number;
  notes: string;
}

export interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
}

/** One ranked row of the board the reader sees. */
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

const MODEL_NAME = 'tvl-weighted implied value v2';

/** Parse the sealed snapshot JSON into a typed shape, tolerating missing fields. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    protocols: protocols.map(normalizeProtocol),
    watchlist: watchlist.filter((s) => typeof s === 'string'),
  };
}

function normalizeProtocol(p: Partial<Protocol>): Protocol {
  return {
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'other'),
    tvl_usd: Number.isFinite(p.tvl_usd) ? (p.tvl_usd as number) : 0,
    age_days: Number.isFinite(p.age_days) ? (p.age_days as number) : 0,
    watchers: Number.isFinite(p.watchers) ? (p.watchers as number) : 0,
    launches: Number.isFinite(p.launches) ? (p.launches as number) : 0,
    notes: String(p.notes ?? ''),
  };
}

/**
 * Build the ranked board and the radar payload from a snapshot.
 *
 * Value = TVL-weighted base, aged down for young protocols, lifted by watchers
 * and launch count. The result is strictly decreasing; ties are broken by
 * watchers then slug so the order is stable and deterministic.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, v: impliedValue(p) }))
    .sort((a, b) => {
      if (b.v !== a.v) return b.v - a.v;
      if (b.p.watchers !== a.p.watchers) return b.p.watchers - a.p.watchers;
      return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
    });

  const rows: BoardRow[] = scored.map((entry, i) => ({
    slug: entry.p.slug,
    name: entry.p.name,
    rank: i + 1,
    implied_value_usd: entry.v,
    farm_steps: farmPlan(entry.p),
  }));

  const board: Board = { rows };
  const radar: Radar = {
    board,
    watchlist: snapshot.watchlist,
    model: MODEL_NAME,
  };
  return { board, radar };
}

/**
 * Implied value in whole dollars. TVL dominates; age discounts young protocols;
 * watchers and launches add a bounded premium. Always a positive integer.
 */
function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(1, p.age_days);
  const watchers = Math.max(0, p.watchers);
  const launches = Math.max(0, p.launches);

  const base = Math.log1p(tvl) * 9000;
  const ageFactor = 1 - 1 / (1 + age / 120);
  const watchFactor = 1 + Math.log1p(watchers) * 0.12;
  const launchFactor = 1 + Math.min(launches, 20) * 0.03;

  const raw = base * ageFactor * watchFactor * launchFactor;
  const value = Math.max(1, Math.round(raw));
  return value;
}

/**
 * A 3-12 step farm plan for one protocol, each step 20-600 chars. The plan is
 * derived from the protocol's own record: what to watch, what to farm, and
 * when to act relative to a possible token launch.
 */
function farmPlan(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category || 'other';
  const age = p.age_days;

  steps.push(
    `${p.name} (${p.slug}) holds ${Math.round(p.tvl_usd).toLocaleString()} USD in ${cat}; ` +
      `watch its TVL weekly and note whether inflows accelerate before any token talk.`
  );

  if (p.watchers > 0) {
    steps.push(
      `${p.watchers.toLocaleString()} wallets already watch ${p.name}; ` +
        `join that cohort early so your position is established before a launch, not after.`
      );
  } else {
    steps.push(
      `Nobody is watching ${p.name} yet; that is the quiet window to farm ` +
        `rewards while competition for emissions is thinnest.`
    );
  }

  if (age < 90) {
    steps.push(
      `${p.name} is ${age} days old; young protocols ship fast, so farm ` +
        `the current emissions and re-evaluate every 30 days.`
    );
  } else {
    steps.push(
      `${p.name} has survived ${age} days; farm the steady rewards now and ` +
        `treat any token launch as a bonus, not the plan.`
    );
  }

  steps.push(
    `Track ${p.slug}'s governance forum and Discord for a token-announcement ` +
      `thread; the first honest signal is a vote, not a tweet.`
  );

  if (p.launches > 0) {
    steps.push(
      `${p.name} has run ${p.launches} prior launches; study what each one ` +
        `paid out and farm the next one only if the terms beat the last.`
    );
  } else {
    steps.push(
      `${p.name} has never issued a token; farm the protocol's own ` +
        `rewards now so you are positioned if it ever does.`
    );
  }

  steps.push(
    `Before any token launch, lock the position you want to hold long-term; ` +
      `after a launch, sell enough to cover your cost basis and let the rest run.`
  );

  return steps.slice(0, 12);
}

/**
 * The gate's own check on the board: ranks must be contiguous 1..N, values
 * strictly decreasing, every row must carry a slug from the snapshot, and the
 * watchlist must be fully covered. Returns null when the board is clean.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length === 0) return 'board has no rows';
  if (rows.length > 4000) return `board has ${rows.length} rows, over 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object') return `row ${i + 1} is not an object`;
    if (r.rank !== i + 1) return `row ${i + 1} rank is ${r.rank}, expected ${i + 1}`;
    if (!slugs.has(r.slug)) return `row ${i + 1} slug ${r.slug} is not in the snapshot`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i + 1} implied_value_usd is not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i + 1} implied_value_usd ${r.implied_value_usd} is not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${i + 1} farm_steps has ${Array.isArray(steps) ? steps.length : 0} steps, need 3-12`;
    }
    for (let s = 0; s < steps.length; s++) {
      const len = typeof steps[s] === 'string' ? steps[s].length : 0;
      if (len < 20 || len > 600) {
        return `row ${i + 1} farm_steps[${s}] is ${len} chars, need 20-600`;
      }
    }
  }

  const covered = new Set(rows.map((r) => r.slug));
  for (const w of snapshot.watchlist) {
    if (!covered.has(w)) return `watchlist slug ${w} is not covered by the board`;
  }
  return null;
}

/** Serialize the radar payload as a browser-loadable data.js script. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Read a snapshot from disk and return the parsed shape (used by local runs). */
export function loadSnapshot(path: string): Snapshot {
  return parseSnapshot(readFileSync(path, 'utf8'));
}
