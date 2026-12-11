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
  apr_pct: number;
  tvl_change_7d_pct: number;
  age_days: number;
  has_token: boolean;
  [k: string]: unknown;
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length ? v : fallback;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function log1p(n: number): number {
  return Math.log1p(Math.max(0, n));
}

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || typeof parsed !== 'object') throw new Error('snapshot is not an object');
  return parsed;
}

function protocolsOf(snapshot: Snapshot): Protocol[] {
  const list = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  return list.filter((p): p is Protocol => !!p && typeof p === 'object' && !num(p.has_token, 0));
}

function watchlistOf(snapshot: Snapshot): Set<string> {
  const raw = snapshot.watchlist;
  const set = new Set<string>();
  if (Array.isArray(raw)) raw.forEach((s) => set.add(str(s)));
  else if (raw && typeof raw === 'object') Object.keys(raw).forEach((k) => set.add(k));
  return set;
}

// Implied value: a claim about what the record is worth if a token is issued.
// tvl anchors the floor, fees compound it, momentum and age tilt the multiple.
export function impliedValue(p: Protocol): number {
  const tvl = Math.max(1, p.tvl_usd);
  const fee = clamp01(p.fee_bps / 1000);
  const apr = clamp01(p.apr_pct / 100);
  const momentum = clamp01(p.tvl_change_7d_pct / 100);
  const age = clamp01(p.age_days / 365);
  const multiple = 1 + 0.35 * fee + 0.25 * apr + 0.4 * momentum + 0.1 * age;
  return Math.round(tvl * multiple);
}

export function scoreProtocol(p: Protocol, watched: boolean): number {
  const value = impliedValue(p);
  const watchedBoost = watched ? 1.05 : 1;
  return Math.round(value * watchedBoost);
}

export function farmPlan(p: Protocol): string {
  const tvl = num(p.tvl_usd);
  const apr = num(p.apr_pct);
  const momentum = num(p.tvl_change_7d_pct);
  if (tvl < 1_000_000) return `Small base: deposit before the crowd finds ${p.name}, harvest the low-fee window.`;
  if (momentum < -10) return `Bleeding TVL: wait for the outflow to flatten, then farm the rebound.`;
  if (apr >= 10) return `Fat APY: compound weekly, take profit at the first fee-raise rumor.`;
  return `Steady engine: stake now, add on dips, exit before any airdrop snapshot.`;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  implied_value_usd: number;
  score: number;
  watched: boolean;
  farm_plan: string;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: { rows: BoardRow[]; watched: string[] } } {
  const watched = watchlistOf(snapshot);
  const rows = protocolsOf(snapshot).map((p) => {
    const isWatched = watched.has(p.slug) || watched.has(p.name);
    return {
      slug: str(p.slug),
      name: str(p.name, p.slug),
      category: str(p.category, 'other'),
      tvl_usd: num(p.tvl_usd),
      implied_value_usd: impliedValue(p),
      score: scoreProtocol(p, isWatched),
      watched: isWatched,
      farm_plan: farmPlan(p),
    };
  });
  rows.sort((a, b) => (a.score === b.score ? a.slug.localeCompare(b.slug) : b.score - a.score));
  return { board: rows, radar: { rows, watched: [...watched] } };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!board.length) return 'the board is empty';
  for (const row of board) {
    if (!row.slug || !row.name) return 'a row is missing slug or name';
    if (!Number.isFinite(row.score) || row.score < 0) return `row ${row.slug} has a bad score`;
    if (!row.farm_plan) return `row ${row.slug} has no farm plan`;
  }
  if (board.some((r, i) => i && r.score > board[i - 1]!.score)) return 'board is not sorted by score';
  return null;
}

export function dataScript(radar: { rows: BoardRow[]; watched: string[] }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
