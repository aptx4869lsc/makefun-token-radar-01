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

export interface TokenRecord {
  name?: string;
  symbol?: string;
  marketCap?: number;
  volume24h?: number;
  liquidity?: number;
  holders?: number;
  concentration?: number;
  raiseSize?: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function norm(value: number, floor: number, ceil: number): number {
  if (ceil <= floor) return 0;
  return clamp01((value - floor) / (ceil - floor));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function scoreToken(raw: Record<string, unknown>): TokenScore {
  const t = raw as TokenRecord;
  const name = String(t.name ?? t.symbol ?? 'unknown');

  const caps = (raw.protocols ?? []).map((p) => Number((p as TokenRecord).marketCap ?? 0));
  const capCeil = Math.max(1e6, ...caps, Number(t.marketCap ?? 0));

  const signals: Record<string, number> = {
    marketCap: Math.round(35 * norm(Number(t.marketCap ?? 0), 0, capCeil)),
    volume: Math.round(20 * norm(Number(t.volume24h ?? 0), 0, capCeil / 10)),
    liquidity: Math.round(20 * norm(Number(t.liquidity ?? 0), 0, capCeil / 20)),
    holders: Math.round(10 * norm(Number(t.holders ?? 0), 0, 5000)),
    concentration: Math.round(10 * (1 - clamp01(Number(t.concentration ?? 1)))),
    raise: Math.round(5 * norm(Number(t.raiseSize ?? 0), 0, capCeil / 5)),
  };

  const score = signals.marketCap + signals.volume + signals.liquidity + signals.holders + signals.concentration + signals.raise;
  return { name, score, signals };
}
