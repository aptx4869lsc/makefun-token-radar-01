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
}

export interface Snapshot {
  protocols: Protocol[];
  floor_usd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  momentum: number;
  farm_plan: string;
}

export interface Radar {
  rows: BoardRow[];
  model: string;
  floor_usd: number;
}

const FALLBACK_FLOOR = 50_000_000;

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protos = Array.isArray(data.protocols) ? data.protocols : [];
  const floor = Number(data.floor_usd) || FALLBACK_FLOOR;
  const seen = new Set<string>();
  const protocols: Protocol[] = [];
  for (const p of protos) {
    if (!p || typeof p.slug !== 'string' || seen.has(p.slug)) continue;
    seen.add(p.slug);
    protocols.push({
      slug: p.slug,
      name: typeof p.name === 'string' ? p.name : p.slug,
      category: typeof p.category === 'string' ? p.category : 'other',
      tvl_usd: Number(p.tvl_usd) || 0,
      mcap_usd: Number(p.mcap_usd) || 0,
      ch_24h: Number(p.ch_24h) || 0,
      fee_30d_usd: Number(p.fee_30d_usd) || 0,
      emissions: Number(p.emissions) || 0,
      age_days: Number(p.age_days) || 0,
    });
  }
  return { protocols, floor_usd: floor };
}

function impliedValue(p: Protocol, floor: number): number {
  const tvl = Math.max(p.tvl_usd, 1);
  const fee = Math.max(p.fee_30d_usd, 0);
  const emissions = Math.max(p.emissions, 0.0001);
  const base = (tvl * 0.12) + (fee * 8) + (tvl / emissions) * 0.05;
  const ageFactor = 1 + Math.min(p.age_days, 365) / 730;
  return Math.round(base * ageFactor + floor * 0.001);
}

function momentum(p: Protocol): number {
  const tvl = Math.max(p.tvl_usd, 1);
  const feeRatio = p.fee_30d_usd / tvl;
  const ch = p.ch_24h;
  return Math.round(((feeRatio * 100) + ch) * 100) / 100;
}

function farmPlan(p: Protocol): string {
  const tvl = p.tvl_usd;
  const feeRatio = p.fee_30d_usd / Math.max(tvl, 1);
  if (p.emissions > 0 && feeRatio < 0.01) {
    return `Hold liquidity through the emission window; fees are thin at ${feeRatio.toFixed(3)}% of TVL.`;
  }
  if (p.ch_24h > 15) {
    return `Rage-quit the LP before the 24h spike mean-reverts; harvest fees now.`;
  }
  if (feeRatio >= 0.05) {
    return `Concentrated LP on the fee-heavy pool; compound daily.`;
  }
  return `Wait for a fee catalyst; TVL ${tvl.toLocaleString()} with no emission left to farm.`;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    implied_value_usd: impliedValue(p, snapshot.floor_usd),
    momentum: momentum(p),
    farm_plan: farmPlan(p),
  }));
  rows.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd ||
    b.momentum - a.momentum ||
    a.slug.localeCompare(b.slug)
  );
  return {
    board: rows,
    radar: { rows, model: 'implied-value v1', floor_usd: snapshot.floor_usd },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.slug || !row.name || !row.farm_plan) return `incomplete row: ${row.slug}`;
    if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `non-positive implied value: ${row.slug}`;
    }
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) {
      return 'board not sorted by implied value';
    }
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
