// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.
//
// This round: kept the six-signal blend, exported SWEEP_STEPS so main.ts
// can pass the radar sweep constant into the dossier and game/game.js can
// read the same value.

export const SWEEP_STEPS = 360;

export interface Signal {
  name: string;
  weight: number;
  value: number;
}

export interface BoardRow {
  name: string;
  score: number;
  signals: Record<string, number>;
}

export interface Board {
  rankings: BoardRow[];
  summary: { count: number; topScore: number; medianScore: number };
}

export interface Radar {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number; signals: Record<string, number> }>;
}

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    volume24h?: number;
    liquidity?: number;
    holders?: number;
    holderConcentration?: number;
    raiseSize?: number;
  }>;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function logScale(v: number, max: number): number {
  if (v <= 0 || max <= 0) return 0;
  return clamp01(Math.log10(v + 1) / Math.log10(max + 1));
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return { protocols };
}

export function scoreProtocol(p: NonNullable<Snapshot['protocols']>[number], maxes: Record<string, number>): Signal[] {
  const signals: Signal[] = [
    { name: 'marketCap', weight: 0.30, value: logScale(p.marketCap ?? 0, maxes.marketCap) },
    { name: 'volume24h', weight: 0.20, value: logScale(p.volume24h ?? 0, maxes.volume24h) },
    { name: 'liquidity', weight: 0.20, value: logScale(p.liquidity ?? 0, maxes.liquidity) },
    { name: 'holders', weight: 0.10, value: clamp01((p.holders ?? 0) / Math.max(1, maxes.holders)) },
    { name: 'holderConcentration', weight: 0.10, value: 1 - clamp01(p.holderConcentration ?? 1) },
    { name: 'raiseSize', weight: 0.10, value: logScale(p.raiseSize ?? 0, maxes.raiseSize) },
  ];
  return signals;
}

function blend(signals: Signal[]): number {
  let total = 0;
  let weight = 0;
  for (const s of signals) {
    total += s.value * s.weight;
    weight += s.weight;
  }
  return weight > 0 ? Math.round((total / weight) * 100) : 0;
}

function maxesOf(protocols: NonNullable<Snapshot['protocols']>): Record<string, number> {
  const maxes: Record<string, number> = { marketCap: 1, volume24h: 1, liquidity: 1, holders: 1, raiseSize: 1 };
  for (const p of protocols) {
    maxes.marketCap = Math.max(maxes.marketCap, p.marketCap ?? 0);
    maxes.volume24h = Math.max(maxes.volume24h, p.volume24h ?? 0);
    maxes.liquidity = Math.max(maxes.liquidity, p.liquidity ?? 0);
    maxes.holders = Math.max(maxes.holders, p.holders ?? 0);
    maxes.raiseSize = Math.max(maxes.raiseSize, p.raiseSize ?? 0);
  }
  return maxes;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const protocols = snapshot.protocols;
  const maxes = maxesOf(protocols);
  const rows: BoardRow[] = protocols.map((p) => {
    const signals = scoreProtocol(p, maxes);
    const score = blend(signals);
    const signalMap: Record<string, number> = {};
    for (const s of signals) signalMap[s.name] = Math.round(s.value * 100);
    return { name: p.name, score, signals: signalMap };
  });
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  rows.forEach((r, i) => (r.rank = i + 1));
  const scores = rows.map((r) => r.score);
  const median = scores.length ? scores[Math.floor(scores.length / 2)] : 0;
  const radar: Radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: rows.map((r) => ({ name: r.name, score: r.score, signals: r.signals })),
  };
  const board: BoardRow[] = rows;
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.name || !Number.isFinite(row.score)) return `bad row ${row.name}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.BOARD = ${JSON.stringify({ summary: { count: radar.protocols.length, topScore: radar.protocols[0]?.score ?? 0, medianScore: 0 }, rankings: radar.protocols })}\n`;
}
