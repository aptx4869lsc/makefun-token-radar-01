// The radar's model: one snapshot in, one ranked board out.
// Implied value follows only from the snapshot's own figures.

export interface Snapshot {
  watchlist: string[];
  protocols: Protocol[];
}

export interface Protocol {
  name: string;
  category: string;
  tvl_usd: number;
  change_7d: number;
  activity: number;
  token?: {
    market_cap_usd?: number;
    coingecko_id?: string;
    symbol?: string;
  };
}

export interface BoardRow {
  name: string;
  category: string;
  implied_value_usd: number;
  score: number;
  growth_7d: number;
  farm_plan: string;
}

export interface Radar {
  rows: BoardRow[];
  live: Array<{ name: string; market_cap_usd: number }>;
  generated_at: string;
}

const BASE_MULTIPLE = 0.12;
const TVL_MULTIPLIER_WEIGHT = 1.0;
const GROWTH_FLOOR = -60;
const GROWTH_CEIL = 120;

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Partial<Snapshot>;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return {
    watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist.map(String) : [],
    protocols: parsed.protocols.map((p) => ({
      name: String(p.name ?? '') || 'unknown',
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      change_7d: Number(p.change_7d ?? 0),
      activity: Number(p.activity ?? 1),
      token: p.token ? {
        market_cap_usd: p.token.market_cap_usd,
        coingecko_id: p.token.coingecko_id,
        symbol: p.token.symbol,
      } : undefined,
    })),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isPreToken(p: Protocol): boolean {
  return !p.token || (!p.token.market_cap_usd && !p.token.coingecko_id && !p.token.symbol);
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * BASE_MULTIPLE;
  const growth = clamp(p.change_7d, GROWTH_FLOOR, GROWTH_CEIL);
  return base * (1 + growth / 100) * TVL_MULTIPLIER_WEIGHT * p.activity;
}

function scoreOf(p: Protocol): number {
  return impliedValue(p);
}

function farmPlan(p: Protocol): string {
  const growth = clamp(p.change_7d, GROWTH_FLOOR, GROWTH_CEIL);
  if (growth >= 50) return 'Watch: TVL is climbing fast; wait for a pullback before farming.';
  if (growth <= -20) return 'Dip: TVL is bleeding; wait for stabilization before adding exposure.';
  return 'Farm: TVL is steady; deposit liquidity and stake rewards now.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const pre = snapshot.protocols.filter(isPreToken);
  const board: BoardRow[] = pre.map((p) => ({
    name: p.name,
    category: p.category,
    implied_value_usd: impliedValue(p),
    score: scoreOf(p),
    growth_7d: clamp(p.change_7d, GROWTH_FLOOR, GROWTH_CEIL),
    farm_plan: farmPlan(p),
  }));
  board.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const live = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .map((p) => ({ name: p.name, market_cap_usd: p.token?.market_cap_usd ?? 0 }));
  return {
    board,
    radar: { rows: board, live, generated_at: 'snapshot' },
  };
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0 && snapshot.protocols.length > 0) return 'empty board';
  for (const row of board) {
    if (!Number.isFinite(row.score) || row.score < 0) return `bad score for ${row.name}`;
    if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd < 0) return `bad implied value for ${row.name}`;
  }
  return null;
}
