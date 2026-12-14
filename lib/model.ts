// The pricing model for token-radar-01. One transparent formula, no hidden weights:
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//
// momentum is the only term that can move a protocol two ranks in a week.
// freshness rewards protocols listed inside the last 90 days with 1.15x.
// chain spread is a small bonus for multi-chain deployments.
// the whole product is capped at 3 x tvl.
//
// Every number the dashboard shows comes from this module; nothing is precomputed.

import { join } from 'node:path';

/** Category multiples: what a token would be worth if the protocol's record stayed as it is. */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.6,
  Perp: 1.55,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.25,
  Other: 1.0,
};

/** Freshness: a protocol listed inside this many days gets a small bonus. */
const FRESHNESS_WINDOW_DAYS = 90;
const FRESHNESS_BONUS = 1.15;

/** Chain spread: a small bonus for every chain beyond the first, capped. */
const CHAIN_SPREAD_MAX = 1.12;

/** The implied value can never exceed this multiple of TVL. */
const VALUE_CAP_MULTIPLE = 3;

/** Momentum: how much a 7-day change moves the price. */
const MOMENTUM_SENSITIVITY = 0.9;

export interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    mcap_usd: number | null;
    change_7d: number | null;
    listed_at: string | null;
    fee_30d_usd: number | null;
    emissions: number | null;
    watchlist: boolean;
  }>;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

export interface Radar {
  as_of: string;
  model: string;
  rows: BoardRow[];
}

/** Parse the sealed snapshot, refusing anything the gate would not read. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (typeof data.as_of !== 'string' || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing as_of or protocols');
  }
  return data;
}

/** Whole days from as_of to listed_at, or null when the protocol has no date. */
function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(asOf);
  const b = Date.parse(listedAt);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

/** The freshness term: 1.15x inside the window, 1.0x outside it. */
function freshness(asOf: string, listedAt: string | null): number {
  const days = ageDays(asOf, listedAt);
  if (days === null) return 1;
  return days <= FRESHNESS_WINDOW_DAYS ? FRESHNESS_BONUS : 1;
}

/** The chain-spread term: a small bonus for every chain beyond the first. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1;
  const bonus = 1 + (n - 1) * 0.03;
  return Math.min(CHAIN_SPREAD_MAX, bonus);
}

/** The momentum term: 1 + 0.9 x the 7-day change. */
function momentum(change7d: number | null): number {
  if (change7d === null || Number.isNaN(change7d)) return 1;
  return 1 + MOMENTUM_SENSITIVITY * change7d;
}

/** The category multiple, defaulting to 1.0 for an unknown category. */
function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** The implied value, capped at 3 x TVL. */
function impliedValue(row: Snapshot['protocols'][number], asOf: string): number {
  const tvl = row.tvl_usd;
  if (tvl === null || tvl <= 0) return 0;
  const raw = tvl
    * categoryMultiple(row.category)
    * momentum(row.change_7d)
    * freshness(asOf, row.listed_at)
    * chainSpread(row.chains);
  return Math.min(raw, tvl * VALUE_CAP_MULTIPLE);
}

/** One farm step per protocol, written from its category. */
function farmSteps(row: Snapshot['protocols'][number]): string[] {
  const tvl = row.tvl_usd === null ? 0 : row.tvl_usd;
  const fee = row.fee_30d_usd === null ? 0 : row.fee_30d_usd;
  const base = [
    `Watch ${row.name} on ${row.chains[0] ?? 'its chain'} and record the TVL every day at the same hour.`,
    `Collect the fee proof: ${fee >= 1e6 ? '$' + (fee / 1e6).toFixed(1) + 'M' : '$' + Math.round(fee).toLocaleString('en-US')} in 30 days is the number to beat.`,
    `Track the ${row.category} competitors on the same chain and note who is taking share.`,
    `Write down the exit: if TVL drops 20% in a week, the thesis is broken.`,
    `Log every governance vote that touches emissions or fee switches.`,
    `Book the position in a memo: what you would pay, what you would sell, and why.`,
  ];
  return base.map((s, i) => s + ` (step ${i + 1} of 6, TVL $${Math.round(tvl).toLocaleString('en-US')}).`);
}

/** Build the ranked board and the radar payload from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  });

  let rank = 0;
  let prev = NaN;
  for (const row of rows) {
    if (row.implied_value_usd !== prev) {
      rank = rows.indexOf(row) + 1;
      prev = row.implied_value_usd;
    }
    row.rank = rank;
  }

  const radar: Radar = {
    as_of: snapshot.as_of,
    model: 'tvl x category x momentum x freshness x chain spread, capped at 3x tvl',
    rows,
  };
  return { board: rows, radar };
}

/** The gate's own shape check: the board must cover the watchlist and rank strictly. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board has too many rows';
  const slugs = new Set(snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug));
  if (board.length !== slugs.size) return 'board does not cover the watchlist';
  for (const row of board) {
    if (!slugs.has(row.slug)) return `board has a slug the watchlist lacks: ${row.slug}`;
    if (!Number.isInteger(row.rank) || row.rank < 1) return `bad rank for ${row.slug}`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== 6) return `farm steps for ${row.slug} are not six`;
  }
  for (let i = 1; i < board.length; i--) {
    if (board[i].rank > board[i - 1].rank) return 'ranks are not ordered';
    if (board[i].rank === board[i - 1].rank && board[i].slug < board[i - 1].slug) return 'ties are not broken by slug';
  }
  return null;
}

/** The dashboard's data script: window.RADAR = { rows, model }. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}
