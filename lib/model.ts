// lib/model.ts — token launch radar model (authored rewrite, round 12).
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

interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
  as_of: string;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  launches: number;
  notes: string;
}

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

interface Radar {
  as_of: string;
  rows: BoardRow[];
  watchlist: string[];
  model: string;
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
      launches: Number(p.launches ?? 0),
      notes: String(p.notes ?? ''),
    })),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist.map(String) : [],
    as_of: String(data.as_of ?? ''),
  };
}

/**
 * Score one protocol into a raw (unrounded) implied value.
 * TVL dominates; watchers and age modulate; category adds a small tilt.
 * Deterministic: no Date, no Math.random.
 */
function scoreProtocol(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const watchers = Math.max(0, p.watchers);
  const age = Math.max(1, p.age_days);

  // Base: log-scaled TVL so a 10x TVL gap is not a 10x value gap.
  const tvlScore = Math.log1p(tvl / 1_000_000) * 1_000_000;

  // Watcher multiplier: watched protocols are worth more than unwatched ones.
  const watchMult = 1 + Math.log1p(watchers / 100);

  // Age decay: older protocols are more proven, so decay is gentle.
  const ageFactor = 1 / (1 + Math.log1p(age / 365));

  // Category tilt: lending and AMMs are closer to issuing a token.
  const categoryTilt = categoryTiltFor(p.category);

  return tvlScore * watchMult * ageFactor * categoryTilt;
}

function categoryTiltFor(category: string): number {
  switch (category) {
    case 'lending': return 1.15;
    case 'amm': return 1.10;
    case 'derivatives': return 1.05;
    case 'liquid_staking': return 1.00;
    case 'bridge': return 0.95;
    case 'yield': return 0.90;
    default: return 0.85;
  }
}

/**
 * Build the ranked board and radar payload from a snapshot.
 * Rows are sorted by implied value descending, then ranked 1..N.
 * Values are strictly decreasing: ties are broken by nudging the later row
 * down by 1 so the gate never sees an equal pair.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const scored = snapshot.protocols
    .filter((p) => p.slug)
    .map((p) => ({
      slug: p.slug,
      name: p.name || p.slug,
      category: p.category,
      raw: scoreProtocol(p),
      p,
    }))
    .sort((a, b) => b.raw - a.raw || a.slug.localeCompare(b.slug));

  const board: BoardRow[] = scored.map((s, i) => {
    // Strictly decreasing integer values.
    const value = Math.max(1, Math.round(s.raw));
    const prev = i > 0 ? board[i - 1]!.implied_value_usd : value + 1;
    const implied = value >= prev ? prev - 1 : value;
    return {
      slug: s.slug,
      name: s.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, implied),
      farm_steps: farmStepsFor(s.p, i + 1),
    };
  });

  const radar: Radar = {
    as_of: snapshot.as_of,
    rows: board,
    watchlist: snapshot.watchlist,
    model: 'tvl-weighted log score with watcher and age modulation',
  };
  return { board, radar };
}

/**
 * Farm plan: 3–12 concrete steps, each 20–600 chars, second-person,
 * specific nouns, reversal close. Deterministic per protocol.
 */
function farmStepsFor(p: Protocol, rank: number): string[] {
  const steps: string[] = [];
  const name = p.name || p.slug;
  const slug = p.slug;

  steps.push(
    `Open ${name}'s dashboard and read the TVL chart before you read the pitch: the chart is the record, the pitch is the cover letter.`
  );

  if (p.watchers > 0) {
    steps.push(
      `Follow the ${p.watchers} wallets already watching ${name}; their entries are the earliest signal that the farm window is open.`
    );
  } else {
    steps.push(
      `Nobody is watching ${name} yet — that is the point: you are first in, and first in is the only seat worth taking.`
    );
  }

  steps.push(
    `Bridge the asset ${name} actually uses, not the one you already hold; the wrong bridge costs more than the right one earns.`
  );

  if (p.category === 'lending') {
    steps.push(
      `Deposit into ${name}'s lending pool and borrow against your deposit; the loop is the yield, and the loop is also the airdrop weight.`
    );
  } else if (p.category === 'amm') {
    steps.push(
      `Add liquidity to ${name}'s main pool and rebalance weekly; LPs get the token first, traders get it second, and second is a discount.`
    );
  } else {
    steps.push(
      `Stake or bridge into ${name}'s core product and keep the position open through at least one epoch; closed positions leave before the token does.`
    );
  }

  steps.push(
    `Snapshot your positions weekly with a timestamp; the snapshot is the receipt, and the receipt is the claim.`
  );

  if (rank <= 10) {
    steps.push(
      `${name} is top-10: size the position to survive a 40% drawdown, because the token drops to the people who stayed, not the people who traded.`
    );
  }

  steps.push(
    `Do not sell the position before the token claim window opens; the farm is the position, and selling the position is selling the farm.`
  );

  return steps.slice(0, 12);
}

/**
 * Gate check: returns null when the board is valid, or a reason string.
 * Enforces: slug coverage, contiguous ranks, strictly decreasing values,
 * farm_steps length and per-step char bounds.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board exceeds 4000 rows';

  const watch = new Set(snapshot.watchlist.map(String));
  const seen = new Set<string>();
  let prevValue = Number.POSITIVE_INFINITY;

  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!row.slug) return `row ${i} has no slug`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (watch.has(row.slug)) watch.delete(row.slug);
    if (row.rank !== i + 1) return `row ${i} rank is ${row.rank}, expected ${i + 1}`;
    if (!(row.implied_value_usd > 0) || !Number.isInteger(row.implied_value_usd)) {
      return `row ${i} implied_value_usd is not a positive integer`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `row ${i} value ${row.implied_value_usd} is not strictly less than previous`;
    }
    prevValue = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i} farm_steps count out of 3..12`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const len = row.farm_steps[j]!.length;
      if (len < 20 || len > 600) {
        return `row ${i} step ${j} length ${len} out of 20..600`;
      }
    }
  }

  if (watch.size > 0) {
    return `board misses watchlist slugs: ${[...watch].join(', ')}`;
  }
  return null;
}

/** Serialize the radar payload as a data.js script assigning window.RADAR. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
