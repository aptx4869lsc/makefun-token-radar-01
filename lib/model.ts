// The scoring model: implied value, momentum, and a farm plan per protocol.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  ch_24h: number;
  fee_30d_usd: number;
  emissions: number;
  age_days: number;
  tokens: number;
}

export interface Snapshot {
  protocols: Protocol[];
  floor_usd: number;
}

export interface BoardRow extends Protocol {
  implied_value_usd: number;
  momentum: number;
  farm_plan: string;
}

export interface Radar {
  rows: BoardRow[];
  floor_usd: number;
  model: string;
}

const FALLBACK_FLOOR = 50_000_000;

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protos = Array.isArray(data.protocols) ? data.protocols : [];
  const floor = Number(data.floor_usd) > 0 ? Number(data.floor_usd) : FALLBACK_FLOOR;
  return { protocols: protos as Protocol[], floor_usd: floor };
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function impliedValue(p: Protocol, floor: number): number {
  const tvl = Math.max(num(p.tvl_usd), 0);
  const fees = Math.max(num(p.fee_30d_usd), 0);
  const emissions = Math.max(num(p.emissions), 0);
  const age = Math.max(num(p.age_days), 1);
  const feeMultiple = fees > 0 ? fees * 12 : 0;
  const emissionDrag = emissions > 0 ? Math.min(emissions / (emissions + fees + 1), 0.9) : 0;
  const ageFactor = Math.min(Math.log10(age + 1) / 3, 1);
  const value = (tvl * 0.35 + feeMultiple * 4) * (1 - emissionDrag) * (0.5 + ageFactor * 0.5);
  return Math.max(Math.round(value), floor * 0.01);
}

function momentum(p: Protocol): number {
  const ch = num(p.ch_24h);
  const fees = Math.max(num(p.fee_30d_usd), 0);
  const age = Math.max(num(p.age_days), 1);
  const feeMomentum = fees > 0 ? Math.min(Math.log10(fees + 1) / 6, 1) : 0;
  return Math.round((ch * 0.6 + feeMomentum * 40) * 10) / 10;
}

function farmPlan(p: Protocol, value: number, floor: number): string {
  const tvl = num(p.tvl_usd);
  const fees = num(p.fee_30d_usd);
  const emissions = num(p.emissions);
  const ratio = value / floor;
  if (ratio < 0.1) return `Hold: ${p.name} sits below the floor at $${Math.round(value / 1000)}K implied; wait for TVL above $${Math.round(tvl / 1000)}K before farming.`;
  if (emissions > fees * 2) return `Skip: ${p.name} emits ${Math.round(emissions)} tokens per $1 fees; supply outpaces demand, do not stake.`;
  if (fees > 0 && tvl > 1_000_000) return `Farm: ${p.name} yields $${Math.round(fees / 30)}/day on $${Math.round(tvl / 1000)}K TVL; stake now, harvest before any token drops.`;
  return `Watch: ${p.name} has ${p.category || 'unknown'} activity but thin fees; recheck weekly.`;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const floor = snapshot.floor_usd;
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const value = impliedValue(p, floor);
    return {
      ...p,
      implied_value_usd: value,
      momentum: momentum(p),
      farm_plan: farmPlan(p, value, floor),
    };
  });
  rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : 1));
  const radar: Radar = { rows, floor_usd: floor, model: 'implied-value v1: TVL*0.35 + fees*48, emission-dragged, age-weighted' };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.slug || typeof row.implied_value_usd !== 'number') return `bad row: ${row.slug}`;
    if (!row.farm_plan || row.farm_plan.length < 8) return `thin plan: ${row.slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return 'not sorted';
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
