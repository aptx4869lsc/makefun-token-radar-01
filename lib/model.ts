// The pricing model for token-radar-01.
//
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
// Every term is read off the snapshot, so the same snapshot always yields the same board.

export interface Snapshot {
  as_of: string;
  protocols: {
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    fee_30d_usd: number | null;
    emissions_usd: number | null;
    listed_at: string | null;
  }[];
  watchlist: (string | { slug?: string; name?: string })[];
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
  rows: BoardRow[];
  model: Record<string, unknown>;
}

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Oracle: 1.05,
  Index: 0.9,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function freshness(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(ref)) return 1.0;
  const days = Math.max(0, (ref - listed) / 86_400_000);
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentumTerm(change7d: number | null): number {
  if (change7d === null || Number.isNaN(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

function farmStepsFor(category: string, row: BoardRow): string[] {
  const slug = row.slug;
  const tvl = row.tvl_usd === null ? 0 : row.tvl_usd;
  const base = [
    `${category} protocol ${slug}: open the position page and record the current TVL of $${Math.round(tvl).toLocaleString('en-US')} plus the 7-day change, so the board's momentum term has a dated source.`,
    `Collect the fee ledger for the last 30 days on ${row.chains.join(' and ')} and note the daily fee in USD, because fees are the cash flow a future token would inherit.`,
    `Watch the emissions schedule: if the protocol prints a reward token, log the annualized emissions in USD and the unlock dates, since emissions set the sell pressure after launch.`,
    `Check the governance forum and the protocol's own docs for a token vote or a treasury proposal; quote the thread and the date, because a live vote is the strongest pre-launch signal.`,
    `Farm the base pool on the chain with the deepest liquidity, stake the LP token, and compound the reward token weekly; keep the tx hashes so the yield is auditable.`,
    `Exit rule: if TVL drops 20% in 7 days or the fee run-rate halves, close the position and write down the reason; the board's implied value is a claim, not a promise.`,
  ];
  return base;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  if (typeof data.as_of !== 'string') {
    throw new Error('snapshot: missing as_of');
  }
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: data.as_of, protocols: data.protocols, watchlist };
}

export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    const tvl = p.tvl_usd ?? null;
    const multiple = categoryMultiple(p.category);
    const mom = momentumTerm(p.change_7d ?? null);
    const fresh = freshness(p.listed_at, snapshot.as_of);
    const spread = chainSpread(p.chains ?? []);
    const implied = tvl === null ? 0 : Math.min(3 * tvl, tvl * multiple * mom * fresh * spread);
    const row: BoardRow = {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains ?? [],
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: tvl,
      momentum: p.change_7d ?? null,
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions_usd ?? null,
      farm_steps: [],
    };
    row.farm_steps = farmStepsFor(p.category, row);
    rows.push(row);
  }
  rows.sort((a, b) => {
    if (a.implied_value_usd !== b.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 * change_7d',
    freshness: '1.15 inside 90 days, 1.05 inside 365 days, else 1.0',
    chain_spread: '1.08 at 5+ chains, 1.05 at 3+, 1.02 at 2+',
    cap: '3 x tvl',
  };
  return { rows, model };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board has more than 4000 rows';
  const seen = new Set<string>();
  for (const row of board) {
    if (!row.slug || seen.has(row.slug)) return `duplicate or missing slug: ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isFinite(row.implied_value_usd)) return `implied value is not finite: ${row.slug}`;
    if (row.rank < 1) return `rank below 1: ${row.slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.rank !== board[i - 1]!.rank + 1) return `rank sequence breaks at ${board[i]!.slug}`;
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `board is not sorted at ${board[i]!.slug}`;
    }
  }
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w.slug || w.name) || ''));
  for (const slug of watch) {
    if (slug && !seen.has(slug)) return `watchlist slug missing from board: ${slug}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}
