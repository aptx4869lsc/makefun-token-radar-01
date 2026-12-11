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

// Normalise a raw value to 0-100 with a floor and a ceiling.
function normalise(value: number, floor: number, ceil: number): number {
  if (ceil <= floor) return 0;
  const clamped = Math.max(floor, Math.min(ceil, value));
  return Math.round(((clamped - floor) / (ceil - floor)) * 100);
}

// Score one token from its raw snapshot fields.
export function scoreToken(token: {
  name: string;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holders: number;
  holderConcentration: number;
  raiseSize: number;
}): TokenScore {
  const signals = {
    marketCap: normalise(token.marketCap, 0, 100_000_000),
    volume: normalise(token.volume24h, 0, 5_000_000),
    liquidity: normalise(token.liquidity, 0, 2_000_000),
    holders: normalise(token.holders, 100, 20_000),
    concentration: normalise(100 - token.holderConcentration, 0, 100),
    raise: normalise(token.raiseSize, 0, 10_000_000),
  };
  const score = Math.round(
    signals.marketCap * 0.22 +
    signals.volume * 0.18 +
    signals.liquidity * 0.2 +
    signals.holders * 0.15 +
    signals.concentration * 0.15 +
    signals.raise * 0.1
  );
  return { name: token.name, score, signals };
}
