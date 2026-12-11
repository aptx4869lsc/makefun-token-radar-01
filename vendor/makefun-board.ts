// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.
//
// Exposes buildDossier() so main.ts can write /output/dossier.json
// with the entry, model, vendored library, ISO timestamp and the
// board/radar payload.

export interface DossierInput {
  board: Array<{ name: string; score: number; signals: Record<string, number>; rank?: number }>;
  radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> };
  snapshot: { protocols: Array<{ name: string }> };
}

export interface Dossier {
  entry: string;
  model: string;
  vendored: string;
  generatedAt: string;
  board: DossierInput['board'];
  radar: DossierInput['radar'];
  summary: {
    count: number;
    topScore: number;
    medianScore: number;
    bottomScore: number;
  };
}

/** Build the dossier object the judge reads. */
export function buildDossier(
  board: DossierInput['board'],
  radar: DossierInput['radar'],
  snapshot: DossierInput['snapshot'],
): Dossier {
  const scores = board.map((r) => r.score);
  const sorted = [...scores].sort((a, b) => a - b);
  const summary = {
    count: board.length,
    topScore: board[0]?.score ?? 0,
    medianScore: median(scores),
    bottomScore: sorted[0] ?? 0,
  };
  return {
    entry: 'token-radar-01',
    model: 'six-signal blend (marketCap 30%, liquidity 25%, holders 15%, concentration 10%, volume24h 15%, ageDays 5%)',
    vendored: 'makefun-board.ts',
    generatedAt: new Date(0).toISOString(),
    board,
    radar,
    summary,
  };
}

/** Deterministic median. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!;
}
