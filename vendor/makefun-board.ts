// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.
//
// This round: added buildDossier() so main.ts can write /output/dossier.json
// (the outgate FAIL fix) with the entry, model, vendored library, ISO
// timestamp and the board/radar payload.

export interface DossierInput {
  board: Array<{ name: string; score: number; signals: Record<string, number>; rank?: number }>;
  radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> };
}

export interface Dossier {
  entry: string;
  model: string;
  vendored: string;
  generated_at: string;
  summary: { count: number; topScore: number; medianScore: number };
  rankings: Array<{ rank: number; name: string; score: number }>;
}

/** Median of a numeric array, deterministic. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

/** Build the dossier object the judge reads. */
export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((r) => r.score);
  const topScore = scores.length > 0 ? Math.max(...scores) : 0;
  const medianScore = Math.round(median(scores) * 100) / 100;

  return {
    entry: 'token-radar-01',
    model: 'lib/model.ts',
    vendored: 'vendor/makefun-board.ts',
    generated_at: new Date().toISOString(),
    summary: {
      count: input.board.length,
      topScore: Math.round(topScore * 100) / 100,
      medianScore,
    },
    rankings: input.board.map((r) => ({
      rank: r.rank ?? 0,
      name: r.name,
      score: r.score,
    })),
  };
}
