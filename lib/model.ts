// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.

export const SWEEP_STEPS = 360;

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    volume24h?: number;
    liquidity?: number;
    holders?: number;
    concentration?: number;
    raiseSize?: number;
    [key: string]: unknown;
  }>;
}

export interface BoardRow {
  name: string;
  score: number;
  signals: Record<string, number>;
  rank: number;
}

export interface RadarPayload {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number }>;
}

/** Parse the raw snapshot JSON into a typed shape. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot must carry a protocols array');
  }
  return data;
}

/** Clamp a value into 0-100. */
function clamp(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/** Log-scale normalise a non-negative metric to 0-100. */
function norm(value: number, floor: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const v = Math.log10(value / floor + 1);
  return clamp((v / 6) * 100);
}

/** Score one protocol from its raw metrics. */
function scoreOne(p: Snapshot['protocols'][number]): { score: number; signals: Record<string, number> } {
  const marketCap = typeof p.marketCap === 'number' ? p.marketCap : 0;
  const volume24h = typeof p.volume24h === 'number' ? p.volume24h : 0;
  const liquidity = typeof p.liquidity === 'number' ? p.liquidity : 0;
  const holders = typeof p.holders === 'number' ? p.holders : 0;
  const concentration = typeof p.concentration === 'number' ? p.concentration : 0;
  const raiseSize = typeof p.raiseSize === 'number' ? p.raiseSize : 0;

  const sMarket = norm(marketCap, 1_000_000);
  const sVolume = norm(volume24h, 100_000);
  const sLiquidity = norm(liquidity, 50_000);
  const sHolders = norm(holders, 100);
  const sConcentration = clamp(100 - concentration);
  const sRaise = norm(raiseSize, 500_000);

  const score = clamp(
    sMarket * 0.25 +
    sVolume * 0.15 +
    sLiquidity * 0.2 +
    sHolders * 0.15 +
    sConcentration * 0.15 +
    sRaise * 0.1
  );

  return {
    score: Math.round(score * 100) / 100,
    signals: {
      market: Math.round(sMarket * 100) / 100,
      volume: Math.round(sVolume * 100) / 100,
      liquidity: Math.round(sLiquidity * 100) / 100,
      holders: Math.round(sHolders * 100) / 100,
      concentration: Math.round(sConcentration * 100) / 100,
      raise: Math.round(sRaise * 100) / 100,
    },
  };
}

/** Build the ranked board and radar payload from a snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarPayload } {
  const scored = snapshot.protocols.map((p) => {
    const { score, signals } = scoreOne(p);
    return { name: p.name, score, signals };
  });

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const board: BoardRow[] = scored.map((row, i) => ({ ...row, rank: i + 1 }));

  const radar: RadarPayload = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: board.map((r) => ({ name: r.name, score: r.score })),
  };

  return { board, radar };
}

/** Gate check: refuse a board that is empty or carries NaN scores. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'board is empty';
  if (board.length !== snapshot.protocols.length) return 'board row count mismatch';
  for (const row of board) {
    if (!Number.isFinite(row.score)) return `non-finite score for ${row.name}`;
  }
  return null;
}

/** Build the data.js script the dashboard reads. */
export function dataScript(radar: RadarPayload): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}
