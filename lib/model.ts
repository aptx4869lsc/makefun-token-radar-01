// lib/model.ts — token launch radar model (authored rewrite, round 7).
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

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  launches: number;
  notes?: string;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist?: string[];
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

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => {
    if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error(`snapshot: protocol[${i}] missing slug or name`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : 'other',
      tvl_usd: Number.isFinite(p.tvl_usd) ? (p.tvl_usd as number) : 0,
      age_days: Number.isFinite(p.age_days) ? (p.age_days as number) : 0,
      watchers: Number.isFinite(p.watchers) ? (p.watchers as number) : 0,
      launches: Number.isFinite(p.launches) ? (p.launches as number) : 0,
      notes: typeof p.notes === 'string' ? p.notes : '',
    };
  });
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist.filter((s) => typeof s === 'string') : [];
  return { protocols, watchlist };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

// Category multipliers: lending and liquid staking are the deepest pre-token
// records, so they carry a premium; thinner categories get a discount.
const CATEGORY_MULT: Record<string, number> = {
  lending: 1.35,
  'liquid-staking': 1.25,
  dex: 1.15,
  bridge: 1.05,
  yield: 0.95,
  'restaking': 1.1,
  'prediction': 0.85,
  'other': 0.9,
};

// Age curve: a protocol that has held TVL for 400+ days is a sturdier record
// than one that launched last week. We log-scale the age so the curve
// flattens past ~2 years.
function ageFactor(ageDays: number): number {
  if (ageDays <= 0) return 0.6;
  const years = ageDays / 365.25;
  return 0.6 + 0.4 * Math.log1p(years) / Math.log1p(3);
}

// Watcher curve: TVL watched by many is worth more than the same TVL watched
// by few. We cap the multiplier so a whale-only protocol is not penalised to
// zero.
function watcherFactor(watchers: number): number {
  if (watchers <= 0) return 0.7;
  return 0.7 + 0.3 * Math.min(1, Math.log1p(watchers) / Math.log1p(5000));
}

// Launch history: a protocol that has already issued a token once is a
// repeat issuer; we discount slightly because the record is less novel.
function launchFactor(launches: number): number {
  if (launches <= 0) return 1.0;
  return Math.max(0.75, 1 - 0.08 * launches);
}

// Core score: TVL is the anchor, everything else modulates it.
function scoreProtocol(p: SnapshotProtocol): number {
  const catMult = CATEGORY_MULT[p.category] ?? 0.9;
  const age = ageFactor(p.age_days);
  const watch = watcherFactor(p.watchers);
  const launch = launchFactor(p.launches);
  // TVL in USD, log-scaled so a $10B protocol is not 1000x a $10M one.
  const tvl = Math.log1p(Math.max(0, p.tvl_usd));
  return tvl * catMult * age * watch * launch;
}

// Convert a raw score to a positive integer USD value. We scale so the top
// protocol lands near $50M and the floor is $1. The scale is deterministic
// given the snapshot.
function scoreToUsd(score: number, maxScore: number): number {
  if (maxScore <= 0) return 1;
  const ratio = score / maxScore;
  // Power curve so the top is well separated from the tail.
  const value = Math.pow(ratio, 0.85) * 50_000_000;
  return Math.max(1, Math.round(value));
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

// Each farm step is 20-600 chars. We generate steps from the protocol's own
// attributes so the plan is specific, not boilerplate.

function farmStepsFor(p: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;

  // Step 1: open a position sized to the protocol's TVL tier.
  const tier = tvl >= 1_000_000_000 ? 'blue-chip' : tvl >= 100_000_000 ? 'mid-tier' : 'early';
  steps.push(
    `Open a ${tier} position in ${p.name} sized to 0.5-2% of your portfolio; the protocol holds $${Math.round(tvl / 1e6)}M in TVL, so your capital is a rounding error to the market but a real signal to you.`
  );

  // Step 2: watch the specific metric that moves first.
  const metric = cat === 'lending' ? 'supply APR' : cat === 'liquid-staking' ? 'staking ratio' : cat === 'dex' ? 'daily volume' : 'TVL growth';
  steps.push(
    `Track ${metric} on ${p.name} weekly; a 10% move in ${metric} within 30 days is the earliest tell that the record is shifting under you.`
  );

  // Step 3: set the exit before you enter.
  const exit = rank <= 10 ? 'a 40% drawdown' : 'a 25% drawdown';
  steps.push(
    `Write down ${exit} as your exit for ${p.name} before you deposit; a pre-committed exit is the only one that survives the moment the number turns red.`
  );

  // Step 4: farm the emissions if any.
  if (p.launches > 0) {
    steps.push(
      `If ${p.name} runs an emissions program, compound the rewards into the position rather than cashing out; the record you are farming is the one that compounds.`
    );
  } else {
    steps.push(
      `No token yet from ${p.name}: farm the governance weight by voting in every proposal, because the weight you hold on day one is the weight that counts when the token does arrive.`
    );
  }

  // Step 5: diversify across the watchlist.
  steps.push(
    `Keep ${p.name} to at most 15% of your pre-token basket; the board ranks ${p.name} at #${rank}, but rank is a claim, not a promise, and the basket is what you actually own.`
  );

  // Step 6: re-read the record quarterly.
  steps.push(
    `Re-read ${p.name}'s on-chain record every quarter; if TVL drops two quarters in a row, demote it in your basket before the market demotes it for you.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const protocols = snapshot.protocols;
  const watchlist = snapshot.watchlist ?? [];

  // Score every protocol.
  const scored = protocols.map((p) => ({
    proto: p,
    score: scoreProtocol(p),
  }));

  // Sort by score descending; stable sort keeps equal-score protocols in
  // snapshot order.
  scored.sort((a, b) => b.score - a.score || protocols.indexOf(a.proto) - protocols.indexOf(b.proto));

  const maxScore = scored.length > 0 ? scored[0].score : 0;

  // Build rows with strictly decreasing implied_value_usd.
  const rows: BoardRow[] = [];
  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < scored.length; i++) {
    const { proto, score } = scored[i];
    let value = scoreToUsd(score, maxScore);
    // Enforce strict decrease: if this value is not strictly less than the
    // previous, decrement until it is.
    while (value >= prevValue) {
      value -= 1;
      if (value < 1) value = 1;
    }
    prevValue = value;
    rows.push({
      slug: proto.slug,
      name: proto.name,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: farmStepsFor(proto, i + 1),
    });
  }

  const board: Board = { rows };
  const radar: Radar = {
    board,
    watchlist,
    model: 'tvl-weighted, age- and watcher-modulated, category premium',
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100-4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watch = new Set(snapshot.watchlist ?? []);
  const seen = new Set<string>();
  let prevRank = 0;
  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || typeof row.slug !== 'string') return `row ${i}: missing slug`;
    if (!slugs.has(row.slug)) return `row ${i}: slug ${row.slug} not in snapshot`;
    if (seen.has(row.slug)) return `row ${i}: duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (watch.has(row.slug) && i >= watch.size) {
      // watchlist slugs must appear; coverage checked below
    }
    if (typeof row.rank !== 'number' || row.rank !== prevRank + 1) {
      return `row ${i}: rank ${row.rank} not consecutive`;
    }
    prevRank = row.rank;
    if (typeof row.implied_value_usd !== 'number' || row.implied_value_usd < 1) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not a positive integer`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `row ${i}: implied_value_usd ${row.implied_value_usd} not strictly less than ${prevValue}`;
    }
    prevValue = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i}: farm_steps count ${Array.isArray(row.farm_steps) ? row.farm_steps.length : 'n/a'} outside 3-12`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const s = row.farm_steps[j];
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} step ${j}: length ${typeof s === 'string' ? s.length : 'n/a'} outside 20-600`;
      }
    }
  }
  // Coverage: every watchlist slug must appear in the board.
  for (const w of watch) {
    if (!seen.has(w)) return `watchlist slug ${w} missing from board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
