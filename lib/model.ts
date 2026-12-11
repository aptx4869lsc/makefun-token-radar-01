// Scoring model for the token launch radar.
//
// Each protocol is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.

export const SWEEP_STEPS = 360;

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    liquidity?: number;
    holders?: number;
    concentration?: number;
    volume24h?: number;
    ageDays?: number;
    category?: string;
    tvl?: number;
    emissions?: number;
  }>;
}

export interface SignalRow {
  name: string;
  score: number;
  signals: Record<string, number>;
  rank?: number;
}

export interface BoardRow extends SignalRow {
  rank: number;
  plan: string;
}

/** Clamp a value into [0, 100]. */
function clamp01(v: number): number {
  if (!isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/** Log-scale normalise a positive metric to 0-100 across the snapshot. */
function normalise(values: number[]): (v: number) => number {
  const pos = values.filter((v) => v > 0);
  if (pos.length === 0) return () => 0;
  const lo = Math.log(Math.min(...pos));
  const hi = Math.log(Math.max(...pos));
  const span = hi - lo;
  return (v: number): number => {
    if (v <= 0) return 0;
    if (span === 0) return 50;
    return clamp01(((Math.log(v) - lo) / span) * 100);
  };
}

/** Parse the raw snapshot JSON into the typed shape. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot must carry a protocols array');
  }
  return parsed;
}

/** Score one protocol against precomputed normalisers. */
function scoreOne(
  p: Snapshot['protocols'][number],
  norm: Record<string, (v: number) => number>,
): SignalRow {
  const marketCap = norm.marketCap((p.marketCap ?? 0));
  const liquidity = norm.liquidity((p.liquidity ?? 0));
  const holders = norm.holders((p.holders ?? 0));
  const concentration = clamp01((p.concentration ?? 0) * 100);
  const volume = norm.volume((p.volume24h ?? 0));
  const age = clamp01(((p.ageDays ?? 30) / 365) * 100);

  const signals = {
    marketCap: Math.round(marketCap),
    liquidity: Math.round(liquidity),
    holders: Math.round(holders),
    concentration: Math.round(concentration),
    volume24h: Math.round(volume),
    ageDays: Math.round(age),
  };

  // Blend weights: market cap 30%, liquidity 25%, holders 15%,
  // concentration 10%, volume 15%, age 5%.
  const score = Math.round(
    marketCap * 0.30 +
    liquidity * 0.25 +
    holders * 0.15 +
    concentration * 0.10 +
    volume * 0.15 +
    age * 0.05,
  );

  return { name: p.name, score, signals };
}

/** Build a farm plan string for one protocol based on its weakest signals. */
function farmPlan(row: SignalRow): string {
  const weak = Object.entries(row.signals)
    .filter(([, v]) => v < 40)
    .sort((a, b) => a[1] - b[1]);
  if (weak.length === 0) return 'Hold steady: all signals healthy, no action needed.';
  const label = weak[0]![0];
  const fixes: Record<string, string> = {
    marketCap: 'Boost visibility: pair with a larger asset to lift notional cap.',
    liquidity: 'Deepen pools: add correlated liquidity on the deepest venue.',
    holders: 'Widen distribution: airdrop to wallets outside the top 100.',
    concentration: 'Deconcentrate: cap any single holder at 5% of supply.',
    volume24h: 'Spark flow: run a deterministic round-robin market maker.',
    ageDays: 'Wait out the ramp: signal strength grows with protocol age.',
  };
  return fixes[label] ?? 'Rebalance the weakest signal first.';
}

/** Build the ranked board and radar payload from a snapshot. */
export function buildRadar(snapshot: Snapshot): {
  board: BoardRow[];
  radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> };
} {
  const ps = snapshot.protocols;
  const norm = {
    marketCap: normalise(ps.map((p) => p.marketCap ?? 0)),
    liquidity: normalise(ps.map((p) => p.liquidity ?? 0)),
    holders: normalise(ps.map((p) => p.holders ?? 0)),
    volume: normalise(ps.map((p) => p.volume24h ?? 0)),
  };

  const scored = ps
    .map((p) => scoreOne(p, norm))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const board: BoardRow[] = scored.map((row, i) => ({
    ...row,
    rank: i + 1,
    plan: farmPlan(row),
  }));

  const radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: scored.map((r) => ({ name: r.name, score: r.score })),
  };

  return { board, radar };
}

/** Gate check: reject a board that is empty or has non-monotonic scores. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'board is empty';
  if (board.length !== snapshot.protocols.length) return 'board row count mismatch';
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.score > board[i - 1]!.score) return `rank ${board[i]!.rank} out of order`;
  }
  for (const row of board) {
    if (row.score < 0 || row.score > 100) return `${row.name} score out of range`;
    if (!row.plan) return `${row.name} has no farm plan`;
  }
  return null;
}

/** Serialize the radar payload as a data.js script for the dashboard. */
export function dataScript(radar: {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number }>;
}): string {
  const summary = {
    count: radar.protocols.length,
    topScore: radar.protocols[0]?.score ?? 0,
    medianScore: median(radar.protocols.map((p) => p.score)),
  };
  const rankings = radar.protocols.map((p, i) => ({
    rank: i + 1,
    name: p.name,
    score: p.score,
  }));
  return `window.BOARD = ${JSON.stringify({ sweepSteps: radar.sweepSteps, rings: radar.rings, summary, rankings })}\n`;
}

/** Deterministic median of a numeric array. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!;
}
