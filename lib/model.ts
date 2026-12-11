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
    liquidityUsd?: number;
    holders?: number;
    concentration?: number;
    ageDays?: number;
    volume24hUsd?: number;
    tvlUsd?: number;
    feePerSwap?: number;
    launch?: boolean;
  }>;
}

export interface BoardRow {
  name: string;
  score: number;
  signals: Record<string, number>;
  rank: number;
  plan: string;
}

export interface Radar {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number }>;
}

/** Parse the snapshot JSON, tolerating a missing protocols array. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(parsed.protocols) ? parsed.protocols : [];
  return { protocols };
}

/** Clamp a value into 0..100. */
function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/** Log-scale a positive value into 0..100 using a fixed reference. */
function logScale(v: number, ref: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return clamp01((Math.log10(v) / Math.log10(ref)) * 100);
}

/** Score one protocol on six signals. */
export function scoreProtocol(p: Snapshot['protocols'][number]): { score: number; signals: Record<string, number> } {
  const mc = logScale(p.marketCap ?? 0, 1_000_000_000);
  const liq = logScale(p.liquidityUsd ?? 0, 50_000_000);
  const conc = clamp01((p.concentration ?? 100) * 100);
  const holders = logScale(p.holders ?? 0, 100_000);
  const age = clamp01((p.ageDays ?? 0) / 365 * 100);
  const vol = logScale(p.volume24hUsd ?? 0, 10_000_000);

  const signals: Record<string, number> = {
    marketCap: Math.round(mc),
    liquidity: Math.round(liq),
    concentration: Math.round(conc),
    holders: Math.round(holders),
    age: Math.round(age),
    volume: Math.round(vol),
  };

  const score = Math.round(
    mc * 0.20 +
    liq * 0.25 +
    conc * 0.15 +
    holders * 0.15 +
    age * 0.10 +
    vol * 0.15
  );

  return { score, signals };
}

/** Build the ranked board and radar payload from a snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const scored = snapshot.protocols
    .filter((p) => p.name)
    .map((p) => {
      const { score, signals } = scoreProtocol(p);
      return { name: p.name!, score, signals };
    });

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const board: BoardRow[] = scored.map((row, i) => ({
    name: row.name,
    score: row.score,
    signals: row.signals,
    rank: i + 1,
    plan: farmPlan(row.score, row.signals),
  }));

  const radar: Radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: scored.map((r) => ({ name: r.name, score: r.score })),
  };

  return { board, radar };
}

/** A short farm plan per protocol, derived from its score and signals. */
function farmPlan(score: number, signals: Record<string, number>): string {
  if (score >= 75) return 'Farm now: deep liquidity and broad holder base make this the safest pre-token position.';
  if (score >= 50) return 'Watch closely: liquidity is building but concentration risk keeps this off the immediate farm list.';
  if (score >= 25) return 'Accumulate small: early-stage protocol with thin liquidity; size positions for slippage.';
  return 'Skip for now: signals too thin to justify a pre-token allocation.';
}

/** Gate check: refuse a board that is empty or has non-monotonic ranks. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0 && snapshot.protocols.length > 0) return 'empty board';
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.score > board[i - 1]!.score) return 'scores not sorted';
  }
  return null;
}

/** Serialize the radar payload as a data.js script. */
export function dataScript(radar: Radar): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}
