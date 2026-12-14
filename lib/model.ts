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
    mcap_usd: number | null;
    change_7d: number | null;
    fee_30d_usd: number | null;
    emissions: number | null;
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
  as_of: string;
  model: string;
  rows: BoardRow[];
}

/** Category multiples: the only place the model is opinionated. */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
};

function multipleFor(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** momentum is a percentage already; the model lifts it by 0.9x and floors at -0.9. */
function momentumFor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return Math.max(-0.9, 0.9 * change7d);
}

/** Freshness: listed inside 90 days of the snapshot's as_of gets 1.15x, else 1.0. */
function freshnessFor(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const anchor = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(anchor)) return 1.0;
  const days = (anchor - listed) / 86_400_000;
  return days >= 0 && days <= 90 ? 1.15 : 1.0;
}

/** Chain spread: one chain 1.0, two 1.05, three or more 1.1. */
function spreadFor(chains: string[]): number {
  const n = chains.length;
  if (n >= 3) return 1.1;
  if (n === 2) return 1.05;
  return 1.0;
}

/** A farm step is one sentence of concrete action, evidence, exit and bookkeeping. */
function farmStep(category: string, slug: string, index: number): string {
  const steps = [
    `Open a small position on ${slug} and record the entry price, the chain and the date in a sheet you own.`,
    `Collect the on-chain evidence the category asks for — fees paid, points claimed, or the vault's share price — and hash the receipts.`,
    `Watch the category's own dashboard for a week; if the metric you farm moves against you by more than ten percent, write down why before you add.`,
    `Set the exit condition before you enter: a price, a date, or a protocol event, and honour it even when the board says the implied value is rising.`,
    `Book the position at cost, not at the board's implied value; the implied value is a claim about a token that may never exist.`,
    `Close the position, reconcile the sheet against the chain, and keep the record so the next protocol on the watchlist starts from evidence.`,
  ];
  return steps[index] ?? steps[0]!;
}

/** Build the ranked board from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = snapshot.as_of;
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w.slug ?? w.name ?? '')));
  const wanted = new Set(watch);

  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => wanted.has(p.slug))
    .map((p) => {
      const tvl = p.tvl_usd ?? 0;
      const multiple = multipleFor(p.category);
      const momentum = momentumFor(p.change_7d);
      const freshness = freshnessFor(p.listed_at, asOf);
      const spread = spreadFor(p.chains);
      const implied = Math.min(3 * tvl, tvl * multiple * (1 + momentum) * freshness * spread);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: implied,
        tvl_usd: p.tvl_usd,
        momentum: p.change_7d,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions,
        farm_steps: [0, 1, 2, 3, 4, 5].map((i) => farmStep(p.category, p.slug, i)),
      };
    });

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((row, i) => { row.rank = i + 1; });

  return {
    board: rows,
    radar: { as_of: asOf, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows },
  };
}

/** The gate's own shape check: ranks strictly decreasing, watchlist covered, rows in range. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1 || board.length > 4000) return `row count ${board.length} outside 1..4000`;
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w.slug ?? w.name ?? '')));
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of watch) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank gap at ${board[i]!.slug}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `rank order broken at ${board[i]!.slug}`;
  }
  return null;
}

/** Parse the snapshot's JSON into the model's shape. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of?: string;
    protocols?: {
      slug?: string;
      name?: string;
      category?: string;
      chains?: string[];
      tvl_usd?: number | null;
      mcap_usd?: number | null;
      change_7d?: number | null;
      fee_30d_usd?: number | null;
      emissions?: number | null;
      listed_at?: string | null;
    }[];
    watchlist?: (string | { slug?: string; name?: string })[];
  };
  const protocols = (raw.protocols ?? []).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'Other'),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: p.tvl_usd ?? null,
    mcap_usd: p.mcap_usd ?? null,
    change_7d: p.change_7d ?? null,
    fee_30d_usd: p.fee_30d_usd ?? null,
    emissions: p.emissions ?? null,
    listed_at: p.listed_at ?? null,
  }));
  return {
    as_of: String(raw.as_of ?? ''),
    protocols,
    watchlist: raw.watchlist ?? [],
  };
}

/** The dashboard's data.js: window.RADAR = { rows, model }. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}
