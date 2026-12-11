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

export interface Protocol {
  name: string;
  marketCap?: number;
  volume24h?: number;
  liquidity?: number;
  holders?: number;
  holderConcentration?: number;
  raiseSize?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function norm(value: number, floor: number, ceil: number): number {
  if (ceil <= floor) return 0;
  return clamp(((value - floor) / (ceil - floor)) * 100, 0, 100);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function scoreToken(p: Protocol): TokenScore {
  const caps = [p.marketCap ?? 0, p.liquidity ?? 0, p.volume24h ?? 0];
  const capMax = Math.max(...caps, 1);

  const marketCap = norm(p.marketCap ?? 0, 0, capMax);
  const volume = norm(p.volume24h ?? 0, 0, capMax);
  const liquidity = norm(p.liquidity ?? 0, 0, capMax);
  const holders = norm(p.holders ?? 0, 0, 100000);
  const concentration = norm(100 - (p.holderConcentration ?? 100), 0, 100);
  const raise = norm(p.raiseSize ?? 0, 0, capMax);

  const score = Math.round(
    marketCap * 0.22 +
    volume * 0.18 +
    liquidity * 0.24 +
    holders * 0.14 +
    concentration * 0.14 +
    raise * 0.08,
  );

  return {
    name: p.name,
    score,
    signals: {
      marketCap,
      volume24h: volume,
      liquidity,
      holders,
      holderConcentration: concentration,
      raiseSize: raise,
    },
  };
}

export function medianScore(scores: number[]): number {
  return Math.round(median(scores));
}
