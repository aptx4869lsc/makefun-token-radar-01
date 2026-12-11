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
  tvl_usd: number;
  implied_value_usd: number;
  score: number;
  state: 'pre-token' | 'live';
  farm_plan: string;
}

export interface Radar {
  rows: BoardRow[];
  live: Array<{ name: string; market_cap_usd: number }>;
  model: string;
}

const BASE_MULTIPLE = 3;
const TVL_MULTIPLIER_WEIGHT = 0.4;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function hasToken(p: Protocol): boolean {
  const t = p.token;
  return !!t && (t.market_cap_usd !== undefined || t.coingecko_id !== undefined || t.symbol !== undefined);
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * BASE_MULTIPLE;
  const growth = clamp(p.change_7d, -60, 120);
  const activity = clamp(p.activity, 0, 2);
  return base * (1 + growth / 100) * (1 + TVL_MULTIPLIER_WEIGHT * activity);
}

function farmPlan(p: Protocol, score: number): string {
  if (p.change_7d >= 20) return 'watch: momentum is hot, wait for a pullback before farming';
  if (p.change_7d <= -20) return 'accumulate: the dump is the entry, farm the dip';
  if (score > 0) return 'steady: lock the position and compound the yield';
  return 'skip: no edge in this one';
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols)) throw new Error('snapshot: protocols must be an array');
  return data;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = [];
  const live: Radar['live'] = [];
  for (const p of snapshot.protocols) {
    if (hasToken(p)) {
      live.push({ name: p.name, market_cap_usd: p.token!.market_cap_usd ?? 0 });
      continue;
    }
    const score = impliedValue(p);
    rows.push({
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      implied_value_usd: Math.round(score),
      score: Math.round(score * 100) / 100,
      state: 'pre-token',
      farm_plan: farmPlan(p, score),
    });
  }
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    board: rows,
    radar: { rows, live, model: 'tvl x 3 x growth x activity' },
  };
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'the board is empty';
  const names = new Set(snapshot.protocols.map((p) => p.name));
  for (const row of board) {
    if (!names.has(row.name)) return `row ${row.name} is not in the snapshot`;
    if (!Number.isFinite(row.score) || row.score < 0) return `row ${row.name} has a bad score`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].score > board[i - 1].score) return 'the board is not sorted by score';
  }
  return null;
}
