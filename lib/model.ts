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
  change_7d: number;
  fdv_if_token: number;
  liquidity_usd: number;
  age_days: number;
  holders: number;
  txns_30d: number;
  watchlisted: boolean;
  has_token: boolean;
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
}

function str(v: unknown, d = ''): string {
  return typeof v === 'string' && v.length ? v : d;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  return data;
}

function asProtocols(raw: unknown): Protocol[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p, i) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const slug = str(o.slug, `protocol-${i}`);
    const hasToken = o.token != null || o.market_cap_usd != null || o.coingecko_id != null || o.symbol != null;
    return {
      slug,
      name: str(o.name, slug),
      category: str(o.category, 'other'),
      tvl_usd: num(o.tvl_usd),
      change_7d: num(o.change_7d),
      fdv_if_token: num(o.fdv_if_token),
      liquidity_usd: num(o.liquidity_usd),
      age_days: num(o.age_days),
      holders: num(o.holders),
      txns_30d: num(o.txns_30d),
      watchlisted: Boolean(o.watchlisted),
      has_token: Boolean(hasToken),
    };
  });
}

const BASE_MULTIPLE = 0.08;
const GROWTH_CAP = { lo: -60, hi: 120 };
const LIQ_MULTIPLE = 0.02;
const AGE_MULTIPLE = 0.05;
const HOLDER_MULTIPLE = 0.01;
const TXN_MULTIPLE = 0.005;
const WATCHLIST_BONUS = 1.15;

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  implied_fdv_usd: number;
  tvl_usd: number;
  growth_7d: number;
  liquidity_usd: number;
  age_days: number;
  holders: number;
  txns_30d: number;
  watchlisted: boolean;
  farm_plan: string;
}

export interface Radar {
  board: BoardRow[];
  market: Array<{ slug: string; name: string; market_cap_usd: number }>;
  totals: { pre_token: number; watchlisted: number; total_tvl_usd: number };
}

function farmPlan(p: Protocol): string {
  if (p.liquidity_usd > 0 && p.tvl_usd > 0) {
    const ratio = p.liquidity_usd / p.tvl_usd;
    if (ratio > 0.2) return 'Liquidity already deep: stake LP, compound, wait for the airdrop multiplier.';
    return 'Thin LP relative to TVL: add paired liquidity now, the farm rewards early LPs.';
  }
  if (p.holders > 1000) return 'No LP yet: bootstrap a pool with a small commitment, then stake it.';
  return 'No LP, few holders: farm governance first, provide liquidity when the pool opens.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const watchlist = Array.isArray(snapshot.watchlist) ? (snapshot.watchlist as string[]) : [];
  const all = asProtocols(snapshot.protocols);
  const watchSet = new Set(watchlist.map((s) => String(s)));

  const preToken = all.filter((p) => !p.has_token);
  const market = all.filter((p) => p.has_token).map((p) => ({ slug: p.slug, name: p.name, market_cap_usd: num((snapshot.protocols as any[]).find((x) => x?.slug === p.slug)?.market_cap_usd) }));

  const rows: BoardRow[] = preToken.map((p) => {
    const growth = clamp(p.change_7d, GROWTH_CAP.lo, GROWTH_CAP.hi);
    let implied = p.tvl_usd * BASE_MULTIPLE;
    implied *= 1 + growth / 100;
    implied += p.liquidity_usd * LIQ_MULTIPLE;
    implied += p.age_days * AGE_MULTIPLE;
    implied += p.holders * HOLDER_MULTIPLE;
    implied += p.txns_30d * TXN_MULTIPLE;
    if (p.watchlisted || watchSet.has(p.slug)) implied *= WATCHLIST_BONUS;
    const impliedFdv = implied + p.fdv_if_token * 0.1;
    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: Math.round(implied),
      implied_fdv_usd: Math.round(impliedFdv),
      tvl_usd: p.tvl_usd,
      growth_7d: growth,
      liquidity_usd: p.liquidity_usd,
      age_days: p.age_days,
      holders: p.holders,
      txns_30d: p.txns_30d,
      watchlisted: p.watchlisted || watchSet.has(p.slug),
      farm_plan: farmPlan(p),
    };
  });

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const radar: Radar = {
    board: rows,
    market,
    totals: {
      pre_token: rows.length,
      watchlisted: rows.filter((r) => r.watchlisted).length,
      total_tvl_usd: rows.reduce((s, r) => s + r.tvl_usd, 0),
    },
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'empty board';
  const watchlist = Array.isArray(snapshot.watchlist) ? (snapshot.watchlist as string[]) : [];
  for (const w of watchlist) {
    if (!board.some((r) => r.slug === w)) return `watchlist protocol missing: ${w}`;
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i].rank !== i + 1) return `rank mismatch at ${i}`;
    if (!Number.isFinite(board[i].implied_value_usd)) return `non-finite value at ${board[i].slug}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
