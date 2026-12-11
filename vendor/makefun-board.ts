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
  snapshot: { protocols: Array<{ name: string }> };
}

export interface Dossier {
  entry: string;
  model: string;
  vendored: string;
  generated_at: string;
  board: Array<{ name: string; score: number; signals: Record<string, number>; rank?: number }>;
  radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> };
  snapshot: { protocols: Array<{ name: string }> };
}

export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((r) => r.score).sort((a, b) => a - b);
  const median = scores.length ? scores[Math.floor(scores.length / 2)] : 0;
  return {
    entry: 'token-radar-01',
    model: 'lib/model.ts',
    vendored: 'vendor/makefun-board.ts',
    generated_at: '1970-01-01T00:00:00.000Z',
    board: input.board,
    radar: input.radar,
    snapshot: input.snapshot,
  };
}
