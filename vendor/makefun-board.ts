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
  const top = scores.length ? scores[scores.length - 1] : 0;
  const mid = Math.floor(scores.length / 2);
  const median = scores.length
    ? scores.length % 2
      ? scores[mid]
      : (scores[mid - 1] + scores[mid]) / 2
    : 0;

  return {
    rankings: scored.map((s, i) => ({ rank: i + 1, name: s.name, score: s.score, signals: s.signals })),
    summary: {
      count: scored.length,
      topScore: top,
      medianScore: Math.round(median),
    },
  };
}
