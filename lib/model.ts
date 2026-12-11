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

export function scoreToken(token: any): TokenScore {
  const mc = num(token.marketCap);
  const vol = num(token.volume24h);
  const liq = num(token.liquidity);
  const holders = num(token.holders);
  const conc = num(token.concentration);
  const raise = num(token.raiseSize);

  const sMc = norm(mc, 1e6, 5e8);
  const sVol = norm(vol, 1e4, 2e7);
  const sLiq = norm(liq, 5e4, 1e7);
  const sHolders = norm(Math.log10(Math.max(holders, 1)), 2, 6);
  const sConc = 100 - norm(conc, 0.05, 0.6);
  const sRaise = norm(raise, 1e5, 5e7);

  const score = Math.round(
    sMc * 0.22 +
    sVol * 0.18 +
    sLiq * 0.20 +
    sHolders * 0.15 +
    sConc * 0.15 +
    sRaise * 0.10
  );

  return {
    name: String(token.name || 'unknown'),
    score: Math.max(0, Math.min(100, score)),
    signals: {
      marketCap: sMc,
      volume: sVol,
      liquidity: sLiq,
      holders: sHolders,
      concentration: sConc,
      raise: sRaise,
    },
  };
}

function num(v: any): number {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

function norm(v: number, lo: number, hi: number): number {
  if (hi <= lo) return 0;
  const x = (v - lo) / (hi - lo);
  return Math.max(0, Math.min(100, Math.round(x * 100)));
}
