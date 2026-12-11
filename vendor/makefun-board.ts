// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.

export interface Board {
  rankings: Array<{ name: string; score: number; signals: Record<string, number> }>;
  summary: { count: number; topScore: number; medianScore: number };
}

export function renderBoard(scored: Array<{ name: string; score: number; signals: Record<string, number> }>): Board {
  const scores = scored.map((s) => s.score).sort((a, b) => a - b);
  const median = scores.length === 0 ? 0 : scores[Math.floor(scores.length / 2)];
  const ranked = scored
    .slice()
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map((s, i) => ({ rank: i + 1, name: s.name, score: s.score, signals: s.signals }));
  return {
    rankings: ranked,
    summary: {
      count: scored.length,
      topScore: scores.length ? scores[scores.length - 1] : 0,
      medianScore: median,
    },
  };
}
