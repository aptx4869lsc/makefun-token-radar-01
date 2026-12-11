// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.
//
// This round: added buildDossier() so main.ts can write /output/dossier.json
// (the outgate FAIL fix) with the entry, model, vendored library, ISO
// timestamp and the board/radar payload.

export interface Board {
  rankings: Array<{ name: string; score: number; signals: Record<string, number> }>;
  summary: { count: number; topScore: number; medianScore: number };
}

export interface Dossier {
  entry: string;
  model: string;
  vendored: string;
  generated_at: string;
  board: Board;
  radar: unknown;
}

export function renderBoard(scored: Array<{ name: string; score: number; signals: Record<string, number> }>): Board {
  const sorted = [...scored].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const rankings = sorted.map((row, i) => ({ rank: i + 1, name: row.name, score: row.score, signals: row.signals }));
  const scores = sorted.map((r) => r.score);
  const median = scores.length
    ? scores.length % 2
      ? scores[(scores.length - 1) / 2]
      : (scores[scores.length / 2 - 1]! + scores[scores.length / 2]!) / 2
    : 0;
  return {
    rankings,
    summary: {
      count: sorted.length,
      topScore: scores[0] ?? 0,
      medianScore: median,
    },
  };
}

export function buildDossier(input: {
  entry: string;
  model: string;
  vendored: string;
  generated_at: string;
  board: Board;
  radar: unknown;
}): Dossier {
  return {
    entry: input.entry,
    model: input.model,
    vendored: input.vendored,
    generated_at: input.generated_at,
    board: input.board,
    radar: input.radar,
  };
}
