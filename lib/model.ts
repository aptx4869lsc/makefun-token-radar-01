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

export interface TokenData {
  name: string;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holderCount: number;
  holderConcentration: number;
  raiseSize: number;
}

function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function percentile(values: number[], target: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.floor((target / 100) * (sorted.length - 1));
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

export function scoreToken(token: TokenData, all: TokenData[]): TokenScore {
  const caps = all.map((t) => t.marketCap);
  const vols = all.map((t) => t.volume24h);
  const liqs = all.map((t) => t.liquidity);
  const holders = all.map((t) => t.holderCount);
  const concs = all.map((t) => t.holderConcentration);
  const raises = all.map((t) => t.raiseSize);

  const capScore = clamp(percentile(caps, token.marketCap / Math.max(...caps) * 100));
  const volScore = clamp(percentile(vols, token.volume24h / Math.max(...vols) * 100));
  const liqScore = clamp(percentile(liqs, token.liquidity / Math.max(...liqs) * 100));
  const holderScore = clamp(percentile(holders, token.holderCount / Math.max(...holders) * 100));
  const concScore = clamp(100 - percentile(concs, token.holderConcentration / Math.max(...concs) * 100));
  const raiseScore = clamp(percentile(raises, token.raiseSize / Math.max(...raises) * 100));

  const score = capScore * 0.25 + volScore * 0.2 + liqScore * 0.2 + holderScore * 0.15 + concScore * 0.15 + raiseScore * 0.05;

  return {
    name: token.name,
    score: Math.round(score * 100) / 100,
    signals: {
      marketCap: capScore,
      volume24h: volScore,
      liquidity: liqScore,
      holderCount: holderScore,
      holderConcentration: concScore,
      raiseSize: raiseScore,
    },
  };
}

export function scoreAll(tokens: TokenData[]): TokenScore[] {
  return tokens.map((t) => scoreToken(t, tokens)).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
