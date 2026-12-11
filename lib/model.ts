// lib/model.ts — token launch radar model (authored rewrite, round 22).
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

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  launches: number;
  description: string;
}

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

interface Radar {
  board: BoardRow[];
  radar: {
    snapshot_size: number;
    protocol_count: number;
    watchlist_count: number;
    categories: string[];
    total_tvl_usd: number;
    median_tvl_usd: number;
    top_slug: string;
    top_value_usd: number;
    coverage: number;
  };
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return {
    protocols: data.protocols.map(normalizeProtocol),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist.map(String) : [],
  };
}

function normalizeProtocol(p: Protocol): Protocol {
  return {
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'other'),
    tvl_usd: Number(p.tvl_usd ?? 0),
    age_days: Number(p.age_days ?? 0),
    watchers: Number(p.watchers ?? 0),
    launches: Number(p.launches ?? 0),
    description: String(p.description ?? ''),
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Compute the implied value of a protocol if its record stayed as it is.
 * TVL is the base; watchers and age modulate it. Categories get a multiplier
 * so a lending protocol with the same TVL as a DEX is worth more (stickier
 * deposits). The result is a positive integer.
 */
function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const watcherBoost = 1 + Math.log1p(Math.max(0, p.watchers)) * 0.08;
  const ageBoost = 1 + Math.min(Math.max(0, p.age_days) / 365, 2) * 0.05;
  const catMult = categoryMultiplier(p.category);
  const raw = tvl * watcherBoost * ageBoost * catMult;
  // Floor at 1 so every row is a positive integer.
  return Math.max(1, Math.round(raw));
}

const CATEGORY_MULT: Record<string, number> = {
  lending: 1.25,
  dex: 1.0,
  bridge: 0.9,
  yield: 1.15,
  restaking: 1.2,
  liquidstaking: 1.1,
  insurance: 1.05,
  other: 1.0,
};

function categoryMultiplier(cat: string): number {
  return CATEGORY_MULT[cat] ?? 1.0;
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

/**
 * Build 3–12 concrete farm steps for a protocol. Each step is 20–600 chars,
 * names a specific action, and is written as a reader would say it aloud.
 * The plan is deterministic: same protocol, same steps.
 */
function farmPlan(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;
  const watchers = p.watchers;

  steps.push(
    `Deposit ${fmtUsd(tvl * 0.1)} into ${p.name} and stake it for the base yield; ` +
    `the record shows ${p.launches} prior launches, so the farm plan starts with the deposit that the protocol already rewards.`
  );

  if (watchers > 1000) {
    steps.push(
      `${p.name} has ${watchers} watchers — join the governance forum, post one specific proposal about ${cat} fee tiers, ` +
      `and vote in every snapshot; watchers who vote get the airdrop weight that non-voters never see.`
    );
  } else {
    steps.push(
      `With only ${watchers} watchers, ${p.name} is early: bridge ${fmtUsd(tvl * 0.05)} from the chain you already use, ` +
      `claim the first-wave multiplier, and refer one address that actually transacts.`
    );
  }

  steps.push(
    `Run one ${cat} position for 30 days and record the realized yield in a spreadsheet; ` +
    `the implied value assumes the record stays as it is, so your job is to keep the position alive and the data clean.`
  );

  if (p.age_days < 180) {
    steps.push(
      `${p.name} is ${p.age_days} days old — the airdrop window is still open; ` +
      `bridge now, transact weekly, and do not withdraw before the snapshot that decides the split.`
    );
  } else {
    steps.push(
      `${p.name} has been live ${p.age_days} days; the easy airdrop is gone, so farm the yield, ` +
      `compound weekly, and sell the token the day it lists if the implied value holds.`
    );
  }

  steps.push(
    `Check the ${p.name} dashboard every Monday: if TVL drops below ${fmtUsd(tvl * 0.7)}, ` +
    `pull half the position and redeploy into the next-ranked protocol on this board.`
  );

  return steps;
}

function fmtUsd(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board from a snapshot. Every protocol gets a row; ranks
 * are 1..N contiguous; implied_value_usd is strictly decreasing.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      implied_value_usd: impliedValue(p),
      farm_steps: farmPlan(p),
    }))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd);

  // Enforce strict decrease: if two adjacent rows tie, nudge the later one down.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  const board: BoardRow[] = rows.map((r, i) => ({
    slug: r.slug,
    name: r.name,
    rank: i + 1,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));

  const tvls = snapshot.protocols.map((p) => p.tvl_usd).sort((a, b) => a - b);
  const median = tvls.length
    ? tvls[Math.floor(tvls.length / 2)]
    : 0;

  const watchSet = new Set(snapshot.watchlist);
  const covered = board.filter((r) => watchSet.has(r.slug)).length;

  return {
    board,
    radar: {
      snapshot_size: JSON.stringify(snapshot).length,
      protocol_count: snapshot.protocols.length,
      watchlist_count: snapshot.watchlist.length,
      categories: Array.from(new Set(snapshot.protocols.map((p) => p.category))).sort(),
      total_tvl_usd: snapshot.protocols.reduce((s, p) => s + p.tvl_usd, 0),
      median_tvl_usd: median,
      top_slug: board[0]?.slug ?? '',
      top_value_usd: board[0]?.implied_value_usd ?? 0,
      coverage: snapshot.watchlist.length
        ? covered / snapshot.watchlist.length
        : 1,
    },
  };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate. Returns null when the board is valid,
 * or a string naming the first violation the gate would refuse.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return `board has ${board.length} rows (max 4000)`;

  const watchSet = new Set(snapshot.watchlist);
  for (const r of board) {
    if (!r.slug) return `row ${r.rank} has no slug`;
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) {
      return `row ${r.rank} slug ${r.slug} not in snapshot`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!board.some((r) => r.slug === slug)) {
      return `watchlist slug ${slug} missing from board`;
    }
  }

  for (let i = 0; i < board.length; i++) {
    if (board[i].rank !== i + 1) return `row ${i} rank ${board[i].rank} != ${i + 1}`;
    if (board[i].implied_value_usd < 1) return `row ${i} value < 1`;
    if (i > 0 && board[i].implied_value_usd >= board[i - 1].implied_value_usd) {
      return `row ${i} value ${board[i].implied_value_usd} not strictly less than row ${i - 1} value ${board[i - 1].implied_value_usd}`;
    }
    const steps = board[i].farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${i} has ${steps?.length ?? 0} farm steps (need 3–12)`;
    }
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} farm step length ${s?.length ?? 0} out of range`;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

/**
 * Produce the data.js script the dashboard reads. The board and radar are
 * embedded as a single JSON object assigned to window.RADAR.
 */
export function dataScript(radar: Radar): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR = ${payload};\n`;
}

// Re-export for main.ts convenience.
export { readFileSync };
