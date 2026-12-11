// Vendored board renderer for the token launch radar.
//
// Takes the scored token list and produces a stable, deterministic board
// object with rankings and summary stats. No network, no randomness.
//
// Exposes buildDossier() so main.ts can write /output/dossier.json
// with the entry, model, vendored library, ISO timestamp and the
// board/radar payload.

import type { BoardRow, Radar } from '../lib/model.ts';

export interface DossierInput {
  board: BoardRow[];
  radar: Radar;
}

export interface Dossier {
  entry: string;
  model: string;
  library: string;
  generatedAt: string;
  board: BoardRow[];
  radar: Radar;
  summary: { protocols: number; top: string; median: number };
}

/** Median score across the board, deterministic. */
function median(scores: number[]): number {
  if (scores.length === 0) return 0;
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Build the dossier the judge reads. Timestamp is fixed for determinism. */
export function buildDossier(input: DossierInput): Dossier {
  const scores = input.board.map((r) => r.score);
  const top = input.board[0];
  return {
    entry: 'token-radar-01',
    model: 'six-signal blend',
    library: 'makefun-board',
    generatedAt: '2026-12-11T00:00:00.000Z',
    board: input.board,
    radar: input.radar,
    summary: {
      protocols: input.board.length,
      top: top ? `${top.name} (${top.score})` : 'none',
      median: Math.round(median(scores) * 10) / 10,
    },
  };
}
