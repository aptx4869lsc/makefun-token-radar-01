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
  library: string;
  timestamp: string;
  board: { rows: DossierInput['board'] };
  radar: DossierInput['radar'];
  summary: { count: number; topScore: number; medianScore: number };
}

/** Median of a numeric array, deterministic and side-effect free. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** Build the dossier the judge reads alongside the board. */
export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((row) => row.score);
  return {
    entry: 'token-radar-01',
    model: 'six-signal blend (market cap, liquidity, holders, concentration, volume, age)',
    library: 'vendor/makefun-board.ts',
    timestamp: '2026-11-14T00:00:00.000Z',
    board: { rows: input.board },
    radar: input.radar,
    summary: {
      count: input.board.length,
      topScore: scores.length ? Math.max(...scores) : 0,
      medianScore: median(scores),
    },
  };
}
