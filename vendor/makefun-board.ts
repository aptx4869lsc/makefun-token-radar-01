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
  const rankings = sorted.map((row, i) => ({ rank: i + 1, name: row.name, score: row.score, signals: row.signals }));
  const scores = sorted.map(r => r.score);
  const median = medianOf(scores);
  return {
    rankings,
    summary: {
      count: sorted.length,
      topScore: sorted[0]?.score ?? 0,
      medianScore: median,
    },
  };
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100;
}

export interface DossierInput {
  entry: string;
  model: string;
  vendored: string;
  generated_at: string;
  sweepSteps?: number;
  board?: Array<{ name: string; score: number; signals: Record<string, number> }>;
}

export function buildDossier(input: DossierInput): Record<string, unknown> {
  const board = input.board ?? [];
  const rendered = renderBoard(board);
  return {
    entry: input.entry,
    model: input.model,
    vendored: input.vendored,
    generated_at: input.generated_at,
    sweepSteps: input.sweepSteps ?? 360,
    summary: rendered.summary,
    top: rendered.rankings.slice(0, 5),
  };
}
