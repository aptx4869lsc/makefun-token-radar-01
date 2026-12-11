// The radar's model: one snapshot in, one ranked board out.
//
// Implied value follows only from the snapshot's own figures:
//   base   = tvl_usd x BASE_MULTIPLE
//   growth = clamp(change_7d, -60, 120) per cent
//   score  = base x (1 + growth/100) x TVL_MULTIPLIER_WEIGHT x activity
//
// A protocol is pre-token when its index entry records no token (no market cap, no CoinGecko id,
// no symbol). Live-token protocols are kept apart and shown as the market's own values.

export interface Snapshot {
  watchlist: string[];
  protocols: Protocol[];
}

export interface Protocol {
  slug: string;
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
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  score: number;
  tvl_usd: number;
  change_7d: number;
  activity: number;
  farm_plan: string;
}

export interface Radar {
  board: BoardRow[];
  live: Array<{ slug: string; market_cap_usd: number }>;
  model: string;
}

const BASE_MULTIPLE = 0.08;
const TVL_MULTIPLIER_WEIGHT = 0.6;

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = (data.protocols ?? []).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'other'),
    tvl_usd: Number(p.tvl_usd ?? 0),
    change_7d: Number(p.change_7d ?? 0),
    activity: Number(p.activity ?? 0),
    token: p.token as Protocol['token'],
  }));
  return {
    watchlist: (data.watchlist ?? []).map(String),
    protocols,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isPreToken(p: Protocol): boolean {
  return !p.token || !(p.token.market_cap_usd > 0 || (p.token.coingecko_id ?? '') !== '' || (p.token.symbol ?? '') !== '');
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * BASE_MULTIPLE;
  const growth = clamp(p.change_7d, -60, 120);
  const activity = clamp(p.activity, 0, 1);
  const score = base * (1 + growth / 100) * (1 + TVL_MULTIPLIER_WEIGHT * activity);
  return Math.round(score);
}

function farmPlan(p: Protocol, score: number): string {
  if (p.change_7d >= 20) return 'Watch for dilution; farm points before the emissions cut.';
  if (p.activity >= 0.7) return 'Deposit now, claim the pre-token multiplier while volume is hot.';
  if (p.tvl_usd < 1_000_000) return 'Small TVL: enter early, exit before the first big farm.';
  return 'Hold TVL steady; the implied value is the TVL, not the hype.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const pre = snapshot.protocols.filter(isPreToken);
  const rows: BoardRow[] = pre.map((p) => {
    const score = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: score,
      score,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      activity: p.activity,
      farm_plan: farmPlan(p, score),
    };
  });
  rows.sort((a, b) => (a.score === b.score ? a.slug.localeCompare(b.slug) : b.score - a.score));

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .map((p) => ({ slug: p.slug, market_cap_usd: p.token?.market_cap_usd ?? 0 }));

  const radar: Radar = {
    board: rows,
    live,
    model: 'base = tvl x 0.08; growth = clamp(change_7d, -60, 120); score = base x (1 + growth/100) x (1 + 0.6 x activity)',
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  const slugs = new Set(board.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].score > board[i - 1].score) return 'board not sorted by score';
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
