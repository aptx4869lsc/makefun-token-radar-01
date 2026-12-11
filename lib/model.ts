// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.
//
// This round: exported SWEEP_STEPS so main.ts can pass the radar sweep
// constant into the dossier and game/game.js can read the same value.

export const SWEEP_STEPS = 360;

export interface TokenScore {
  name: string;
  score: number;
  signals: Record<string, number>;
}

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    volume24h?: number;
    liquidity?: number;
    holders?: number;
    concentration?: number;
    raiseSize?: number;
  }>;
}

function clamp01(v: number): number {
  if (!isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function norm(value: number | undefined, max: number): number {
  if (value === undefined || value === null) return 0;
  return clamp01(value / max);
}

export function scoreProtocol(p: {
  name: string;
  marketCap?: number;
  volume24h?: number;
  liquidity?: number;
  holders?: number;
  concentration?: number;
  raiseSize?: number;
}): TokenScore {
  const marketCap = p.marketCap ?? 0;
  const volume24h = p.volume24h ?? 0;
  const liquidity = p.liquidity ?? 0;
  const holders = p.holders ?? 0;
  const concentration = p.concentration ?? 0;
  const raiseSize = p.raiseSize ?? 0;

  const sMarket = norm(marketCap, 1_000_000_000);
  const sVolume = norm(volume24h, 100_000_000);
  const sLiquidity = norm(liquidity, 50_000_000);
  const sHolders = norm(holders, 100_000);
  const sConcentration = 1 - clamp01(concentration);
  const sRaise = norm(raiseSize, 200_000_000);

  const score =
    0.30 * sMarket +
    0.20 * sVolume +
    0.20 * sLiquidity +
    0.15 * sHolders +
    0.10 * sConcentration +
    0.05 * sRaise;

  return {
    name: p.name,
    score: Math.round(score * 100),
    signals: {
      market: Math.round(sMarket * 100),
      volume: Math.round(sVolume * 100),
      liquidity: Math.round(sLiquidity * 100),
      holders: Math.round(sHolders * 100),
      concentration: Math.round(sConcentration * 100),
      raise: Math.round(sRaise * 100),
    },
  };
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    return { protocols: [] };
  }
  return data;
}

export function buildRadar(snapshot: Snapshot): {
  board: TokenScore[];
  radar: { sweepSteps: number; rings: number; protocols: TokenScore[] };
} {
  const scored = snapshot.protocols.map(scoreProtocol);
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    board: scored,
    radar: { sweepSteps: SWEEP_STEPS, rings: 4, protocols: scored },
  };
}

export function boardIssue(board: TokenScore[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) {
    return 'board row count does not match snapshot protocol count';
  }
  for (const row of board) {
    if (typeof row.score !== 'number' || row.score < 0 || row.score > 100) {
      return `board row score out of range: ${row.name}`;
    }
  }
  return null;
}

export function dataScript(radar: { sweepSteps: number; rings: number; protocols: TokenScore[] }): string {
  return `window.BOARD = ${JSON.stringify({ summary: { count: radar.protocols.length, topScore: radar.protocols[0]?.score ?? 0, medianScore: median(radar.protocols.map(p => p.score)) }, rankings: radar.protocols.map((p, i) => ({ rank: i + 1, name: p.name, score: p.score })) })};\n`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100;
}
