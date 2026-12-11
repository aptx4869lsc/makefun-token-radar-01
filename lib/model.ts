// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.
//
// This round: kept the six-signal blend, exported SWEEP_STEPS so main.ts
// can pass the radar sweep constant into the dossier and game/game.js can
// read the same value.

export const SWEEP_STEPS = 360;

export interface TokenScore {
  name: string;
  score: number;
  signals: Record<string, number>;
}

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    volume24h?: number;
    liquidity?: number;
    holders?: number;
    holderConcentration?: number;
    raiseSize?: number;
  }>;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return data;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function normalise(values: number[]): number[] {
  const max = Math.max(...values, 1);
  return values.map((v) => clamp01(v / max));
}

export function scoreToken(p: NonNullable<Snapshot['protocols'][number]>): TokenScore {
  const caps = [p.marketCap ?? 0, p.volume24h ?? 0, p.liquidity ?? 0, p.holders ?? 0, p.raiseSize ?? 0];
  const [mc, vol, liq, holders, raise] = normalise(caps);
  const concentration = clamp01((p.holderConcentration ?? 0) / 100);
  const score = Math.round(
    mc * 0.30 + vol * 0.20 + liq * 0.20 + holders * 0.10 + raise * 0.10 + concentration * 0.10,
  );
  return {
    name: p.name,
    score,
    signals: { marketCap: mc, volume24h: vol, liquidity: liq, holders, raiseSize: raise, holderConcentration: concentration },
  };
}

export function buildRadar(snapshot: Snapshot): { board: unknown; radar: unknown } {
  const scored = snapshot.protocols.map(scoreToken);
  const board = renderBoard(scored);
  const radar = { sweepSteps: SWEEP_STEPS, rings: 4, protocols: scored };
  return { board, radar };
}

import { renderBoard } from '../vendor/makefun-board.ts';

export function boardIssue(board: unknown, snapshot: Snapshot): string | null {
  if (!board || typeof board !== 'object') return 'board is not an object';
  const b = board as Board;
  if (!Array.isArray(b.rankings)) return 'rankings missing';
  if (b.rankings.length !== snapshot.protocols.length) return 'rankings length mismatch';
  return null;
}

export function dataScript(radar: unknown): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}
