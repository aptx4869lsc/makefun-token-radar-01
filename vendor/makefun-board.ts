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

  const scores = sorted.map((r) => r.score);
  const topScore = scores.length ? scores[0] : 0;
  const medianScore = scores.length ? median(scores) : 0;

  return {
    rankings: sorted.map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, signals: r.signals })),
    summary: { count: sorted.length, topScore, medianScore },
  };
}

function median(arr: number[]): number {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
