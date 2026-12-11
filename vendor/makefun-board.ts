// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.

export interface Board {
  rankings: Array<{ name: string; score: number; signals: Record<string, number> }>;
  summary: { count: number; topScore: number; medianScore: number };
}

export function renderBoard(scored: Array<{ name: string; score: number; signals: Record<string, number> }>): Board {
  const sorted = [...scored].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const rankings = sorted.map((s, i) => ({ rank: i + 1, name: s.name, score: s.score, signals: s.signals }));
  const scores = sorted.map((s) => s.score).sort((a, b) => a - b);
  const median = scores.length ? (scores.length % 2 ? scores[(scores.length - 1) >> 1] : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2) : 0;
  return {
    rankings,
    summary: {
      count: sorted.length,
      topScore: sorted.length ? sorted[0].score : 0,
      medianScore: median,
    },
  };
}
