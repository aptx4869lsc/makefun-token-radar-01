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
  as_of: string;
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
  as_of: string;
  floor_usd: number;
  rows: BoardRow[];
}

const MAX_ROWS = 100;

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const floor = Number(data.floor_usd) > 0 ? Number(data.floor_usd) : 50_000_000;
  return {
    protocols: protocols.map(p => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      mcap_usd: Number(p.mcap_usd ?? 0),
      ch_24h: Number(p.ch_24h ?? 0),
      fee_30d_usd: Number(p.fee_30d_usd ?? 0),
      emissions: Number(p.emissions ?? 0),
      age_days: Number(p.age_days ?? 0),
      tokens: Number(p.tokens ?? 0),
    })),
    floor_usd: floor,
    as_of: String(data.as_of ?? ''),
  };
}

function impliedValue(p: Protocol, floor: number): number {
  const feeRunway = p.fee_30d_usd > 0 ? p.tvl_usd / (p.fee_30d_usd / 30) : p.tvl_usd;
  const base = Math.max(floor, feeRunway * 0.15);
  const emissionDrag = p.emissions > 0 ? 1 / (1 + p.emissions / 1000) : 1;
  const ageBoost = 1 + Math.min(p.age_days / 365, 1) * 0.2;
  return base * emissionDrag * ageBoost;
}

function momentum(p: Protocol): number {
  const feeMomentum = p.fee_30d_usd > 0 ? Math.log10(p.fee_30d_usd + 1) : 0;
  const chSignal = 1 + p.ch_24h / 100;
  return feeMomentum * chSignal;
}

function farmPlan(p: Protocol): string {
  if (p.emissions > 0) {
    return 'Wait for emissions to cool, then stake the LP position before the token drops.';
  }
  if (p.fee_30d_usd > 0) {
    return 'Farm fees now: supply liquidity and compound the fee share daily.';
  }
  return 'No fee stream yet: watch TVL, enter on the first fee-positive week.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols
    .filter(p => p.slug && p.tvl_usd > 0)
    .map(p => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: impliedValue(p, snapshot.floor_usd),
      momentum: momentum(p),
      tvl_usd: p.tvl_usd,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      age_days: p.age_days,
      farm_plan: farmPlan(p),
    }))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug))
    .slice(0, MAX_ROWS);
  return { board: rows, radar: { as_of: snapshot.as_of, floor_usd: snapshot.floor_usd, rows } };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'no rows';
  if (board.length > MAX_ROWS) return `too many rows: ${board.length} max ${MAX_ROWS}`;
  for (const row of board) {
    if (!row.slug || !row.name) return 'row missing slug or name';
    if (!(row.implied_value_usd > 0)) return `non-positive implied value for ${row.slug}`;
    if (typeof row.farm_plan !== 'string' || row.farm_plan.length === 0) return `missing farm plan for ${row.slug}`;
  }
  if (board.some((r, i) => i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd)) return 'board not sorted';
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
