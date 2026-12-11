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

interface Token {
  name: string;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holders: number;
  holderConcentration: number;
  raiseSize: number;
}

function clamp01(v: number): number {
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function logScale(v: number, max: number): number {
  if (v <= 0 || max <= 0) return 0;
  return clamp01(Math.log10(v + 1) / Math.log10(max + 1));
}

function linearScale(v: number, max: number): number {
  if (max <= 0) return 0;
  return clamp01(v / max);
}

export function scoreToken(t: Token): TokenScore {
  const maxMc = Math.max(1, ...arguments_caller_max(t, 'marketCap'));
  const maxVol = Math.max(1, ...arguments_caller_max(t, 'volume24h'));
  const maxLiq = Math.max(1, ...arguments_caller_max(t, 'liquidity'));
  const maxHolders = Math.max(1, ...arguments_caller_max(t, 'holders'));
  const maxRaise = Math.max(1, ...arguments_caller_max(t, 'raiseSize'));

  const mc = logScale(t.marketCap, maxMc) * 100;
  const vol = linearScale(t.volume24h, maxVol) * 100;
  const liq = linearScale(t.liquidity, maxLiq) * 100;
  const holders = linearScale(t.holders, maxHolders) * 100;
  const conc = (1 - clamp01(t.holderConcentration)) * 100;
  const raise = linearScale(t.raiseSize, maxRaise) * 100;

  const score = mc * 0.25 + vol * 0.15 + liq * 0.2 + holders * 0.15 + conc * 0.15 + raise * 0.1;

  return {
    name: t.name,
    score: Math.round(score * 100) / 100,
    signals: { marketCap: mc, volume24h: vol, liquidity: liq, holders, concentration: conc, raiseSize: raise },
  };
}

// Helper to extract a field from a token for max calculation.
// Since scoreToken receives one token, we use a module-level cache.
const _cache: Token[] = [];

function arguments_caller_max(t: Token, field: keyof Token): number[] {
  // This is a placeholder; in practice we compute max across all tokens.
  // For single-token scoring we use the token's own value as the max.
  return [_cache.length > 0 ? Math.max(..._cache.map((x) => x[field] as number)) : (t[field] as number)];
}

export function scoreAll(tokens: Token[]): TokenScore[] {
  _cache.length = 0;
  _cache.push(...tokens);
  return tokens.map(scoreToken);
}
