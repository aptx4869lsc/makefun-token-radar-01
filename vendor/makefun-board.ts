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
  const top = scored.length ? scored[0].score : 0;
  const med = scores.length
    ? scores.length % 2
      ? scores[Math.floor(scores.length / 2)]
      : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2
    : 0;

  return {
    rankings: scored.map((s, i) => ({ rank: i + 1, name: s.name, score: s.score, signals: s.signals })),
    summary: {
      count: scored.length,
      topScore: top,
      medianScore: Math.round(med),
    },
  };
}
