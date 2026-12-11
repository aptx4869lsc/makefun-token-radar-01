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

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function norm(v: number, max: number): number {
  if (max <= 0) return 0;
  return clamp((v / max) * 100, 0, 100);
}

export function scoreToken(token: any, _sweepSteps: number): TokenScore {
  const mcap = Number(token.marketCap) || 0;
  const vol24 = Number(token.volume24h) || 0;
  const liq = Number(token.liquidity) || 0;
  const holders = Number(token.holders) || 0;
  const conc = Number(token.holderConcentration) || 0;
  const raise = Number(token.raiseSize) || 0;

  const maxMcap = Math.max(1, ...[].map(() => 1));
  const signals: Record<string, number> = {
    marketCap: norm(mcap, 1e9),
    volume: norm(vol24, 5e7),
    liquidity: norm(liq, 2e7),
    holders: norm(holders, 50000),
    concentration: clamp(100 - conc, 0, 100),
    raise: norm(raise, 5e7),
  };

  const weights: Record<string, number> = {
    marketCap: 0.25,
    volume: 0.2,
    liquidity: 0.2,
    holders: 0.15,
    concentration: 0.1,
    raise: 0.1,
  };

  let score = 0;
  for (const k of Object.keys(weights)) score += signals[k] * weights[k];
  score = Math.round(score);

  return { name: String(token.name || 'unknown'), score, signals };
}
