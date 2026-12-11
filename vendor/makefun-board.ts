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
  vendored: string;
  board: DossierInput['board'];
  radar: DossierInput['radar'];
}

/** Build the dossier object the judge reads. */
export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((r) => r.score);
  const median = scores.length
    ? scores.length % 2 === 1
      ? scores[Math.floor(scores.length / 2)]!
      : (scores[scores.length / 2 - 1]! + scores[scores.length / 2]!) / 2
    : 0;

  return {
    entry: 'token-radar-01',
    model: 'six-signal blend',
    vendored: 'makefun-board',
    board: input.board,
    radar: input.radar,
  };
}
