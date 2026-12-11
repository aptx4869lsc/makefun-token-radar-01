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
  protocols: Record<string, Protocol>;
}

export interface Protocol {
  tvl_usd?: number;
  change_7d?: number;
  activity?: number;
  market_cap_usd?: number;
  coingecko_id?: string;
  symbol?: string;
  category?: string;
  description?: string;
}

export interface BoardRow {
  protocol: string;
  category: string;
  implied_value_usd: number;
  score: number;
  tvl_usd: number;
  growth_pct: number;
  activity: number;
  pre_token: boolean;
  farm_plan: string;
}

export interface Radar {
  board: BoardRow[];
  watchlist: string[];
  live: Array<{ protocol: string; market_cap_usd: number }>;
  model: string;
}

const BASE_MULTIPLE = 3;
const TVL_MULTIPLIER_WEIGHT = 0.4;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isPreToken(p: Protocol): boolean {
  return !p.market_cap_usd && !p.coingecko_id && !p.symbol;
}

function farmPlan(p: Protocol, implied: number): string {
  const growth = p.change_7d ?? 0;
  if (growth > 20) return `Lock liquidity now; implied value ${implied.toLocaleString('en-US')} USD already prices the run.`;
  if ((p.tvl_usd ?? 0) > 50_000_000) return `Stake the gauge, farm emissions before the token reprices TVL.`;
  return `Deposit small, watch the 7d change, add on the first red week.`;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = data.protocols ?? {};
  const watchlist = data.watchlist ?? Object.keys(protocols);
  return { watchlist, protocols };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = [];
  const live: Array<{ protocol: string; market_cap_usd: number }> = [];

  for (const name of snapshot.watchlist) {
    const p = snapshot.protocols[name];
    if (!p) continue;
    const pre = isPreToken(p);
    const tvl = p.tvl_usd ?? 0;
    const growth = clamp(p.change_7d ?? 0, -60, 120);
    const activity = clamp(p.activity ?? 1, 0.1, 5);
    const base = tvl * BASE_MULTIPLE;
    const score = base * (1 + growth / 100) * TVL_MULTIPLIER_WEIGHT * activity;
    const implied = pre ? Math.round(score) : (p.market_cap_usd ?? 0);

    if (pre) {
      rows.push({
        protocol: name,
        category: p.category ?? 'other',
        implied_value_usd: implied,
        score: Math.round(score * 100) / 100,
        tvl_usd: tvl,
        growth_pct: growth,
        activity,
        pre_token: true,
        farm_plan: farmPlan(p, implied),
      });
    } else {
      live.push({ protocol: name, market_cap_usd: p.market_cap_usd ?? 0 });
    }
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.protocol.localeCompare(b.protocol));
  live.sort((a, b) => b.market_cap_usd - a.market_cap_usd || a.protocol.localeCompare(b.protocol));

  return {
    board: rows,
    radar: { board: rows, watchlist: snapshot.watchlist, live, model: 'tvl x 3 x growth x activity' },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  for (const row of board) {
    if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd < 0) return `bad implied value for ${row.protocol}`;
    if (!row.farm_plan || row.farm_plan.length < 20) return `thin farm plan for ${row.protocol}`;
  }
  if (board.length > snapshot.watchlist.length) return 'more rows than watchlist';
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
