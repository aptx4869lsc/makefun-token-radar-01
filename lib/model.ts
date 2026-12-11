// The radar's model: one snapshot in, one ranked board out.
export interface Snapshot {
  watchlist?: unknown;
  protocols?: unknown;
  [k: string]: unknown;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  fee_bps: number;
  volume_24h_usd: number;
  age_days: number;
  emissions?: string;
  token?: { supply?: number; price_usd?: number };
}

interface Row extends Protocol {
  implied_value_usd: number;
  score: number;
  farm_plan: string;
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : d;
}

function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d;
}

function parseProtocols(raw: unknown): Protocol[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p, i) => {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    return {
      slug: str(o.slug, `protocol-${i}`),
      name: str(o.name, o.slug as string || `protocol-${i}`),
      category: str(o.category, 'other'),
      tvl_usd: num(o.tvl_usd),
      fee_bps: num(o.fee_bps),
      volume_24h_usd: num(o.volume_24h_usd),
      age_days: num(o.age_days),
      emissions: str(o.emissions),
      token: (o.token && typeof o.token === 'object' ? o.token : {}) as { supply?: number; price_usd?: number },
    };
  });
}

export function parseSnapshot(raw: string): Snapshot {
  const o = JSON.parse(raw) as Record<string, unknown>;
  return {
    watchlist: o.watchlist,
    protocols: o.protocols,
  };
}

function impliedValue(p: Protocol): number {
  const tvl = p.tvl_usd || 0;
  const fees = (tvl * (p.fee_bps || 0)) / 10_000;
  const vol = p.volume_24h_usd || 0;
  const age = Math.max(p.age_days || 0, 1);
  const base = fees * 365 + vol * 7;
  const ageBoost = 1 + Math.min(age / 365, 1);
  return Math.round(base * ageBoost);
}

function score(p: Protocol, implied: number): number {
  const tvl = p.tvl_usd || 0;
  const vol = p.volume_24h_usd || 0;
  const fee = p.fee_bps || 0;
  const age = p.age_days || 0;
  const tvlScore = Math.log10(tvl + 1) * 18;
  const volScore = Math.log10(vol + 1) * 12;
  const feeScore = Math.min(fee, 500) / 500 * 20;
  const ageScore = Math.min(age, 730) / 730 * 15;
  const impliedScore = Math.log10(implied + 1) * 35;
  return Math.round((tvlScore + volScore + feeScore + ageScore + impliedScore) * 100) / 100;
}

function farmPlan(p: Protocol): string {
  const tvl = p.tvl_usd || 0;
  const vol = p.volume_24h_usd || 0;
  const fee = p.fee_bps || 0;
  if (tvl > 50_000_000 && vol > 10_000_000) {
    return `Lock ${(tvl / 1e6).toFixed(1)}M TVL in ve${p.name} to capture ${fee}bps fees; compound weekly.`;
  }
  if (vol > 5_000_000) {
    return `Provide liquidity on the ${p.category} pool; harvest ${fee}bps fees daily, rebalance when vol drops.`;
  }
  if (tvl > 10_000_000) {
    return `Stake ${p.name} LP tokens for boosted emissions; exit before unlock.`;
  }
  return `Farm ${p.name} emissions on the base pool; sell rewards into stable, repeat.`;
}

export interface Radar {
  rows: Row[];
  total: number;
  categories: string[];
  generated: string;
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const protocols = parseProtocols(snapshot.protocols);
  const rows: Row[] = protocols.map((p) => {
    const implied = impliedValue(p);
    return { ...p, implied_value_usd: implied, score: score(p, implied), farm_plan: farmPlan(p) };
  });
  rows.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
  const cats = Array.from(new Set(rows.map((r) => r.category))).sort();
  return {
    board: rows,
    radar: { rows, total: rows.length, categories: cats, generated: '2026-12-11T00:00:00Z' },
  };
}

export function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board)) return 'board is not an array';
  if (board.length === 0) return 'board is empty';
  const protos = parseProtocols(snapshot.protocols);
  if (board.length > protos.length) return 'board longer than snapshot';
  for (const r of board) {
    if (!r.slug || typeof r.implied_value_usd !== 'number' || typeof r.score !== 'number') {
      return `row ${r.slug ?? '?'} missing fields`;
    }
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
