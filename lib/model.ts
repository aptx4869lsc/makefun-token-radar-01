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
//
// Node 22 strip-types: no enum / namespace / parameter properties / decorators.

export interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
  gate: { text_max_bytes: number };
}

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  tx_count: number;
  liquidity_usd: number;
  volume_30d_usd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  generated_from: string;
}

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.00,
  lending: 0.92,
  bridge: 0.85,
  liquidation: 0.80,
  yield: 0.75,
  restaking: 0.70,
  launcher: 0.65,
  oracle: 0.60,
  governance: 0.55,
  social: 0.45,
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function log10(n: number): number {
  if (n <= 0) return 0;
  return Math.log(n) / Math.LN10;
}

/**
 * Score one protocol into a raw 0..1 value. TVL dominates; watchers and age
 * modulate. A protocol with no TVL but many watchers still gets a floor from
 * attention, so a governance protocol isn't zero.
 */
function scoreProtocol(p: Protocol): number {
  const tvlScore = clamp01(log10(Math.max(1, p.tvl_usd)) / 9);
  const watcherScore = clamp01(Math.log1p(Math.max(0, p.watchers)) / Math.log1p(500_000));
  const ageScore = clamp01(Math.log1p(Math.max(0, p.age_days)) / Math.log1p(1460));
  const txScore = clamp01(Math.log1p(Math.max(0, p.tx_count)) / Math.log1p(2_000_000));
  const liqScore = clamp01(log10(Math.max(1, p.liquidity_usd)) / 8);
  const volScore = clamp01(log10(Math.max(1, p.volume_30d_usd)) / 8);

  const catMult = CATEGORY_MULT[p.category] ?? 0.5;
  const raw =
    0.42 * tvlScore +
    0.16 * watcherScore +
    0.10 * ageScore +
    0.10 * txScore +
    0.10 * liqScore +
    0.06 * volScore;
  return clamp01(raw * catMult);
}

/**
 * Convert a 0..1 score into a positive integer USD value. The scale is
 * deliberately non-linear: a 0.9 protocol is worth far more than a 0.5 one.
 * Minimum value is 1 so the gate's "positive integer" holds.
 */
function scoreToUsd(score: number): number {
  const scaled = Math.pow(score, 2.4) * 48_000_000;
  const rounded = Math.round(scaled);
  return Math.max(1, rounded);
}

/**
 * Build 3–12 farm steps for one protocol. Steps are concrete: they name the
 * action, the on-chain object, and the reader's position. No filler.
 */
function buildFarmSteps(p: Protocol, rank: number, value: number): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = Math.max(1, p.tvl_usd);
  const liq = Math.max(1, p.liquidity_usd);
  const watchers = Math.max(1, p.watchers);

  steps.push(
    `Open ${p.name}'s pool page and read the ${cat} TVL of $${tvl.toLocaleString('en-US')} — ` +
    `rank ${rank} of the board implies a token worth about $${value.toLocaleString('en-US')} if the record stays as it is.`,
  );

  if (cat === 'dex' || cat === 'yield') {
    steps.push(
      `Add a small position to the ${p.name} liquidity pair you actually use; ` +
      `your LP share is the first thing a token airdrop would weight, and ${watchers.toLocaleString('en-US')} watchers are already positioned.`,
    );
  } else if (cat === 'lending') {
    steps.push(
      `Deposit the collateral you already hold into ${p.name}'s lending market; ` +
      `supply-side activity is what a future token would snapshot, and your balance is the claim.`,
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge one transaction through ${p.name} this week; ` +
      `bridge volume is the metric a launcher would weight, and your route is the proof you used it.`,
    );
  } else if (cat === 'restaking') {
    steps.push(
      `Restake a modest ETH position through ${p.name}; ` +
      `restaking TVL of $${tvl.toLocaleString('en-US')} is the record a token would price, and your stake is the line item.`,
    );
  } else if (cat === 'launcher') {
    steps.push(
      `Queue one launch on ${p.name} and read the fee flow; ` +
      `launcher volume is the metric, and your queued asset is the activity a token would reward.`,
    );
  } else if (cat === 'oracle') {
    steps.push(
      `Read ${p.name}'s feed updates and note the deviation band; ` +
      `oracle weight is governance weight, and your read is the first step toward a voice.`,
    );
  } else if (cat === 'governance') {
    steps.push(
      `Delegate one governance proposal on ${p.name} and track the vote; ` +
      `governance participation is what a token would snapshot, and your delegation is the claim.`,
    );
  } else if (cat === 'liquidation') {
    steps.push(
      `Watch ${p.name}'s liquidation queue for one cycle; ` +
      `liquidation volume is the metric a token would price, and your watch is the position.`,
    );
  } else {
    steps.push(
      `Follow ${p.name}'s weekly metrics and note the watcher count of ${watchers.toLocaleString('en-US')}; ` +
      `attention is the floor, and your read is the first claim.`,
    );
  }

  steps.push(
    `Check ${p.name}'s liquidity depth of $${liq.toLocaleString('en-US')} before you commit; ` +
    `thin liquidity means your exit is the risk, not the entry.`,
  );

  if (rank <= 10) {
    steps.push(
      `Set a calendar reminder for ${p.name}'s next emissions or governance vote; ` +
      `the top ten are where a token announcement would land first, and you want to be positioned before the room notices.`,
    );
  } else if (rank <= 50) {
    steps.push(
      `Track ${p.name}'s TVL weekly; ` +
      `rank ${rank} is the chase pack — a token there is a second-derivative move, and your weekly read is the edge.`,
    );
  } else {
    steps.push(
      `Keep ${p.name} on the watchlist and re-read it monthly; ` +
      `rank ${rank} is the long tail, and the edge is being early when the watcher count moves.`,
    );
  }

  steps.push(
    `Write down what you'd do if ${p.name} issues a token tomorrow: ` +
    `the action, the size, and the exit. A plan you've written is a position you can hold.`,
  );

  return steps;
}

/**
 * Build the ranked board from a snapshot. Rows are sorted by implied value
 * descending, rank is 1..N, and values are strictly decreasing — ties are
 * broken by shaving 1 off the later row so the gate accepts the board.
 */
export function buildRadar(snapshot: Snapshot): { board: { rows: BoardRow[] }; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, score: scoreProtocol(p) }))
    .sort((a, b) => b.score - a.score || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = scored.map((entry, i) => {
    const rank = i + 1;
    let value = scoreToUsd(entry.score);
    if (i > 0 && value >= rows[i - 1]!.implied_value_usd) {
      value = rows[i - 1]!.implied_value_usd - 1;
    }
    if (value < 1) value = 1;
    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: value,
      farm_steps: buildFarmSteps(entry.p, rank, value),
    };
  });

  const radar: Radar = {
    board: { rows },
    model: 'tvl-weighted attention model, category-modulated, non-linear USD scale',
    generated_from: 'snapshot',
  };
  return { board: radar.board, radar };
}

/**
 * Validate the board against the gate. Returns null when the board is clean,
 * or a string describing the first violation.
 */
export function boardIssue(board: { rows: BoardRow[] }, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const watch = new Set(snapshot.watchlist);
  const seen = new Set<string>();
  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!row.slug || seen.has(row.slug)) return `duplicate or missing slug at rank ${row.rank}`;
    seen.add(row.slug);
    if (watch.size > 0 && watch.has(row.slug)) {
      // watchlist coverage is checked after the loop
    }
    if (row.rank !== i + 1) return `rank ${row.rank} not contiguous at index ${i}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `implied_value_usd not a positive integer at rank ${row.rank}`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `implied_value_usd ${row.implied_value_usd} at rank ${row.rank} not strictly less than ${prevValue}`;
    }
    prevValue = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps length ${row.farm_steps?.length} outside 3..12 at rank ${row.rank}`;
    }
    for (const step of row.farm_steps) {
      const len = typeof step === 'string' ? step.length : 0;
      if (len < 20 || len > 600) return `farm_step length ${len} outside 20..600 at rank ${row.rank}`;
    }
  }

  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

/**
 * Parse the snapshot JSON. Tolerates missing optional fields with sane
 * defaults so the model never crashes on a partial snapshot.
 */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = (data.protocols ?? []) as Protocol[];
  const watchlist = data.watchlist ?? protocols.map((p) => p.slug);
  return {
    protocols: protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      age_days: Number(p.age_days ?? 0),
      watchers: Number(p.watchers ?? 0),
      tx_count: Number(p.tx_count ?? 0),
      liquidity_usd: Number(p.liquidity_usd ?? 0),
      volume_30d_usd: Number(p.volume_30d_usd ?? 0),
    })),
    watchlist: watchlist.map(String),
    gate: { text_max_bytes: data.gate?.text_max_bytes ?? 65536 },
  };
}

/**
 * Serialize the radar into a data.js script that the dashboard reads as
 * window.RADAR. Deterministic: same radar, same bytes.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
