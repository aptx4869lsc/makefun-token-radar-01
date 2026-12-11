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
    volume?: number;
    ageDays?: number;
    tvl?: number;
    feeBps?: number;
    emissions?: number;
    [k: string]: unknown;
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

/** Parse the sealed snapshot, tolerating missing fields. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as { protocols?: Snapshot['protocols'] };
  if (!Array.isArray(data.protocols)) {
    throw new Error('snapshot has no protocols array');
  }
  return { protocols: data.protocols };
}

const clamp = (v: number, lo = 0, hi = 100): number => Math.max(lo, Math.min(hi, v));

/** Normalise one signal to 0-100 against the snapshot's own min/max. */
function normalise(values: number[], v: number | undefined): number {
  if (v === undefined || Number.isNaN(v)) return 50;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return 50;
  return clamp(((v - min) / (max - min)) * 100);
}

const WEIGHTS: Record<'cap' | 'liq' | 'holders' | 'conc' | 'vol' | 'age', number> = {
  cap: 0.28,
  liq: 0.22,
  holders: 0.14,
  conc: 0.16,
  vol: 0.12,
  age: 0.08,
};

/** Score one protocol against the snapshot-wide signal ranges. */
function scoreOne(p: Snapshot['protocols'][number], ranges: Record<string, number[]>): BoardRow {
  const cap = normalise(ranges.marketCap, p.marketCap);
  const liq = normalise(ranges.liquidity, p.liquidity);
  const holders = normalise(ranges.holders, p.holders);
  const conc = normalise(ranges.concentration, p.concentration);
  const vol = normalise(ranges.volume, p.volume);
  const age = normalise(ranges.ageDays, p.ageDays);

  const score = clamp(
    cap * WEIGHTS.cap +
      liq * WEIGHTS.liq +
      holders * WEIGHTS.holders +
      conc * WEIGHTS.conc +
      vol * WEIGHTS.vol +
      age * WEIGHTS.age,
  );

  const signals = { cap, liq, holders, conc, vol, age };
  return { name: p.name, score: Math.round(score * 10) / 10, signals, rank: 0, plan: planFor(score, signals) };
}

/** A farm plan a reader can act on, keyed off the weakest signal. */
function planFor(score: number, signals: Record<string, number>): string {
  if (score >= 75) return 'Watch closely; farm liquidity provisioning before any token claim.';
  if (score >= 50) return 'Accumulate exposure now; hedge the pre-token window with stablecoin pairs.';
  if (score >= 25) return 'Monitor only; wait for holder concentration to thin out.';
  return 'Skip; the record does not support a token claim worth farming.';
}

/** Build the ranked board and the radar payload from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const ps = snapshot.protocols;
  const ranges = {
    marketCap: ps.map((p) => Number(p.marketCap ?? 0)),
    liquidity: ps.map((p) => Number(p.liquidity ?? 0)),
    holders: ps.map((p) => Number(p.holders ?? 0)),
    concentration: ps.map((p) => Number(p.concentration ?? 0)),
    volume: ps.map((p) => Number(p.volume ?? 0)),
    ageDays: ps.map((p) => Number(p.ageDays ?? 0)),
  };

  const board = ps
    .map((p) => scoreOne(p, ranges))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  board.forEach((row, i) => (row.rank = i + 1));

  const radar: Radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: board.map((r) => ({ name: r.name, score: r.score })),
  };
  return { board, radar };
}

/** The gate's own shape checks; returns null when the board is clean. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count does not match the snapshot';
  for (const row of board) {
    if (!row.name || row.score < 0 || row.score > 100) return `row ${row.name} is out of range`;
    if (!row.plan) return `row ${row.name} has no plan`;
  }
  return null;
}

/** The dashboard payload as a data.js script. */
export function dataScript(radar: Radar): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}
