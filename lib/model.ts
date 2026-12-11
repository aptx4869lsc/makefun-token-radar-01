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

export interface TokenInput {
  name: string;
  marketCap?: number;
  volume24h?: number;
  liquidity?: number;
  holders?: number;
  concentration?: number;
  raiseSize?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function logScale(v: number, floor: number): number {
  if (v <= floor) return 0;
  return Math.log10(v / floor);
}

function signalFrom(value: number, floor: number, peak: number): number {
  if (value <= floor) return 0;
  const t = logScale(value, floor) / logScale(peak, floor);
  return Math.round(clamp(t * 100, 0, 100));
}

export function scoreToken(token: TokenInput): TokenScore {
  const signals: Record<string, number> = {
    marketCap: signalFrom(token.marketCap || 0, 1_000_000, 100_000_000),
    volume24h: signalFrom(token.volume24h || 0, 10_000, 5_000_000),
    liquidity: signalFrom(token.liquidity || 0, 50_000, 10_000_000),
    holders: signalFrom(token.holders || 0, 100, 50_000),
    concentration: 0,
    raiseSize: signalFrom(token.raiseSize || 0, 100_000, 20_000_000),
  };

  const concentration = token.concentration ?? 0;
  signals.concentration = Math.round(clamp((1 - concentration) * 100, 0, 100));

  const score = Math.round(
    signals.marketCap * 0.22 +
    signals.volume24h * 0.18 +
    signals.liquidity * 0.2 +
    signals.holders * 0.15 +
    signals.concentration * 0.15 +
    signals.raiseSize * 0.1
  );

  return { name: token.name, score, signals };
}

export function buildDossier(snapshot: any, board: any, sweepSteps: number): any {
  return {
    generatedBy: 'token-launch-radar',
    sweepSteps,
    tokenCount: (snapshot.tokens || []).length,
    board,
  };
}
