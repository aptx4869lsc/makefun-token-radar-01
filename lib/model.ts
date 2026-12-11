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
  website?: string;
  token_issued?: boolean;
}

export interface Snapshot {
  protocols: Protocol[];
  floor_usd?: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  momentum: number;
  tvl_usd: number;
  fee_30d_usd: number;
  emissions: number;
  age_days: number;
  farm_plan: string;
}

export interface Radar {
  rows: BoardRow[];
  generated_at: string;
  model: string;
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protos = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    protocols: protos.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      ch_24h: num(p.ch_24h),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      age_days: num(p.age_days),
      website: p.website ? String(p.website) : undefined,
      token_issued: p.token_issued === true,
    })),
    floor_usd: num(data.floor_usd, 50_000_000),
  };
}

function impliedValue(p: Protocol, floor: number): number {
  const feeMultiple = p.fee_30d_usd > 0 ? (p.tvl_usd * 0.05) / p.fee_30d_usd : 0;
  const base = Math.max(floor, p.tvl_usd * 0.12 + p.fee_30d_usd * 8);
  const emissionDiscount = p.emissions > 0 ? 1 / (1 + p.emissions * 0.02) : 1;
  const momentumBonus = 1 + Math.max(-0.3, Math.min(0.5, p.ch_24h * 0.01));
  return Math.round(base * emissionDiscount * momentumBonus);
}

function momentumScore(p: Protocol): number {
  const feeRatio = p.tvl_usd > 0 ? p.fee_30d_usd / p.tvl_usd : 0;
  const ageFactor = Math.max(0.2, Math.min(1.5, p.age_days / 365));
  return Math.round(((p.ch_24h * 0.4 + feeRatio * 1000 * 0.6) * ageFactor) * 100) / 100;
}

function farmPlan(p: Protocol): string {
  if (p.token_issued) return 'Token already live: provide liquidity on the active pair and collect fees directly.';
  const feeRatio = p.tvl_usd > 0 ? p.fee_30d_usd / p.tvl_usd : 0;
  if (feeRatio > 0.02) return 'High fee yield: stake in the gauge before the token drops, compound weekly.';
  if (p.emissions > 0) return 'Emissions-funded: lock the LP position to farm the incentive, exit before emissions decay.';
  if (p.ch_24h > 20) return 'Momentum play: enter after the 24h spike cools, size small, set a stop.';
  return 'Pre-launch watch: provide minimal liquidity, wait for the emission announcement.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const floor = snapshot.floor_usd;
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => !p.token_issued && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: impliedValue(p, floor),
      momentum: momentumScore(p),
      tvl_usd: p.tvl_usd,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      age_days: p.age_days,
      farm_plan: farmPlan(p),
    }))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  return {
    board: rows,
    radar: { rows, generated_at: '2026-12-11T00:00:00Z', model: 'token-radar-01 v1' },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board: no pre-token protocols with TVL';
  if (board.length > 100) return 'too many rows: 100 max';
  for (const row of board) {
    if (!row.slug || !row.name) return 'missing slug or name';
    if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd <= 0) return `bad implied value for ${row.slug}`;
    if (typeof row.farm_plan !== 'string' || row.farm_plan.length < 10) return `bad farm plan for ${row.slug}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
