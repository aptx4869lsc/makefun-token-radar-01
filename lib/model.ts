// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.

export interface TokenScore {
  name: string;
  score: number;
  signals: Record<string, number>;
}

export function scoreToken(t: any): TokenScore {
  const mc = num(t.marketCap) || 0;
  const vol = num(t.volume24h) || 0;
  const liq = num(t.liquidity) || 0;
  const holders = num(t.holders) || 0;
  const conc = num(t.holderConcentration) || 0;
  const raise = num(t.raiseSize) || 0;

  const signals = {
    marketCap: normLog(mc, 1e6, 1e10),
    volume: normLog(vol, 1e4, 1e8),
    liquidity: normLog(liq, 5e5, 5e8),
    holders: normLog(holders, 100, 50000),
    concentration: 100 - clamp(conc * 100),
    raise: normLog(raise, 1e5, 1e8),
  };

  const score = Math.round(
    signals.marketCap * 0.20 +
    signals.volume * 0.15 +
    signals.liquidity * 0.20 +
    signals.holders * 0.15 +
    signals.concentration * 0.15 +
    signals.raise * 0.15
  );

  return { name: String(t.name || t.symbol || 'unknown'), score, signals };
}

export function buildDossier(board: any, total: number) {
  return {
    title: 'Token Launch Radar',
    totalProtocols: total,
    ranked: board.rankings.length,
    top: board.rankings.slice(0, 5),
    model: 'six-signal blend, weights in lib/model.ts',
    generated: 'deterministic',
  };
}

function num(v: any): number {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return isNaN(n) ? 0 : n;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function normLog(v: number, lo: number, hi: number): number {
  if (v <= 0) return 0;
  if (v >= hi) return 100;
  const l = Math.log10(v) - Math.log10(lo);
  const span = Math.log10(hi) - Math.log10(lo);
  return Math.round(clamp(l / span) * 100);
}
