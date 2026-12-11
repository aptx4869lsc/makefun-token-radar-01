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
    raise?: number;
  }>;
}

interface Signal {
  name: string;
  value: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function norm(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return clamp01(value / max);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function scoreOne(p: Snapshot['protocols'][number], caps: Record<string, number>): { name: string; score: number; signals: Record<string, number> } {
  const signals: Record<string, number> = {};
  const mc = p.marketCap ?? 0;
  const vol = p.volume24h ?? 0;
  const liq = p.liquidity ?? 0;
  const holders = p.holders ?? 0;
  const conc = p.concentration ?? 0;
  const raise = p.raise ?? 0;

  signals.marketCap = norm(mc, caps.marketCap);
  signals.volume = norm(vol, caps.volume);
  signals.liquidity = norm(liq, caps.liquidity);
  signals.holders = norm(holders, caps.holders);
  signals.concentration = clamp01(1 - conc);
  signals.raise = norm(raise, caps.raise);

  const score = Math.round(
    signals.marketCap * 30 +
    signals.liquidity * 25 +
    signals.holders * 15 +
    signals.concentration * 15 +
    signals.volume * 10 +
    signals.raise * 5,
  );

  return { name: p.name, score, signals };
}

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot must carry a protocols array');
  }
  return parsed;
}

function capsFor(protocols: Snapshot['protocols']): Record<string, number> {
  const maxOf = (pick: (p: Snapshot['protocols'][number]) => number) =>
    protocols.reduce((m, p) => Math.max(m, pick(p)), 0);
  return {
    marketCap: maxOf((p) => p.marketCap ?? 0),
    volume: maxOf((p) => p.volume24h ?? 0),
    liquidity: maxOf((p) => p.liquidity ?? 0),
    holders: maxOf((p) => p.holders ?? 0),
    raise: maxOf((p) => p.raise ?? 0),
  };
}

export function buildRadar(snapshot: Snapshot): { board: Array<{ name: string; score: number; signals: Record<string, number>; rank: number }>; radar: { sweepSteps: number; rings: number; protocols: Array<{ name: string; score: number }> } } {
  const caps = capsFor(snapshot.protocols);
  const scored = snapshot.protocols.map((p) => scoreOne(p, caps));
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const board = scored.map((row, i) => ({ ...row, rank: i + 1 }));
  const scores = board.map((r) => r.score);
  const radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: board.map((r) => ({ name: r.name, score: r.score })),
  };
  return { board, radar };
}

export function boardIssue(board: ReturnType<typeof buildRadar>['board'], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank gap at ${board[i]!.name}`;
    if (!Number.isFinite(board[i]!.score)) return `non-finite score at ${board[i]!.name}`;
  }
  return null;
}

export function dataScript(radar: ReturnType<typeof buildRadar>['radar']): string {
  return `window.BOARD = ${JSON.stringify({ sweepSteps: radar.sweepSteps, rings: radar.rings, summary: { count: radar.protocols.length, topScore: radar.protocols[0]?.score ?? 0, medianScore: median(radar.protocols.map((p) => p.score)) }, rankings: radar.protocols })};\n`;
}
