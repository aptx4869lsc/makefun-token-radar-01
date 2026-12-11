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

function norm(value: number, max: number): number {
  if (max <= 0) return 0;
  return clamp((value / max) * 100, 0, 100);
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function scoreToken(token: any): TokenScore {
  const mc = Number(token.marketCap) || 0;
  const vol = Number(token.volume24h) || 0;
  const liq = Number(token.liquidity) || 0;
  const holders = Number(token.holders) || 0;
  const conc = Number(token.concentration) || 0; // 0-1
  const raise = Number(token.raiseSize) || 0;

  // Normalise each signal against a reference ceiling so scores stay comparable.
  const sMc = norm(mc, 50_000_000);
  const sVol = norm(vol, 5_000_000);
  const sLiq = norm(liq, 2_000_000);
  const sHolders = norm(holders, 20_000);
  const sConc = (1 - conc) * 100; // lower concentration is better
  const sRaise = norm(raise, 10_000_000);

  const signals = {
    marketCap: Math.round(sMc),
    volume: Math.round(sVol),
    liquidity: Math.round(sLiq),
    holders: Math.round(sHolders),
    concentration: Math.round(sConc),
    raise: Math.round(sRaise),
  };

  const score = Math.round(
    sMc * 0.20 +
    sVol * 0.15 +
    sLiq * 0.20 +
    sHolders * 0.15 +
    sConc * 0.15 +
    sRaise * 0.15
  );

  return { name: String(token.name || 'unknown'), score, signals };
}

export function medianScore(scored: TokenScore[]): number {
  return median(scored.map((s) => s.score));
}
