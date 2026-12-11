// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.
//
// Exposes buildDossier() so main.ts can write /output/dossier.json
// with the entry, model, vendored library, ISO timestamp and the
// board/radar payload.

export interface DossierInput {
  board: Array<{ name: string; score: number; signals: Record<string, number>; rank?: number; plan?: string }>;
  radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> };
}

export interface Dossier {
  entry: string;
  model: string;
  library: string;
  generatedAt: string;
  board: DossierInput['board'];
  radar: DossierInput['radar'];
  summary: { count: number; topScore: number; medianScore: number };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((r) => r.score);
  const summary = {
    count: input.board.length,
    topScore: scores.length ? Math.max(...scores) : 0,
    medianScore: Math.round(median(scores) * 10) / 10,
  };
  return {
    entry: 'token-radar-01',
    model: 'six-signal blend (cap, liq, holders, conc, tvl, age, vol, risk)',
    library: 'vendor/makefun-board.ts',
    generatedAt: '2026-12-11T00:00:00.000Z',
    board: input.board,
    radar: input.radar,
    summary,
  };
}
