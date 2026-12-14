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
    tvl_usd: number;
    fee_30d_usd: number | null;
    emissions: number | null;
    change_7d: number | null;
    listed_at: string | null;
    watchlist: boolean;
  }[];
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

export interface Radar {
  as_of: string;
  model: string;
  rows: BoardRow[];
}

/** Category multiples: what a reader would pay today for the fee stream a token would inherit. */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** Freshness from the snapshot's own as_of, never the wall clock. */
function freshness(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return 1.0;
  const days = (b - a) / 86_400_000;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: a small bonus for being deployed where the reader can actually use it. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function momentum(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

/** Farm plans are written per category: a concrete action, the evidence to collect, the exit, the bookkeeping. */
function farmSteps(category: string, row: BoardRow): string[] {
  const head = `${row.name} (${row.slug}) — ${row.category}, TVL $${Math.round(row.tvl_usd).toLocaleString('en-US')}.`;
  const base = [
    `Open the position sized so a 20% drawdown is a rounding error on your balance sheet; record the entry price and the date in the log you keep for this book.`,
    `Collect the fee or reward every cycle it is claimable; claim it, do not let it sit in the contract, and screenshot the claim for the file.`,
    `Watch the metric that pays you: for ${category} that is the fee per unit of TVL; if it halves for two consecutive cycles, write down why before you decide anything.`,
    `Set the exit before you enter: if the metric that pays you drops below the level you wrote down, or the TVL you are tracking falls 30% from your entry, leave.`,
    `Book the realized value at exit in the same log, next to the entry line, so the next position starts from evidence instead of memory.`,
    `Re-read this plan after every cycle; a plan you never revise is a plan you stopped reading.`,
  ];
  return [head, ...base];
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return {
    as_of: String(data.as_of ?? ''),
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: Number(p.tvl_usd ?? 0),
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions ?? null,
      change_7d: p.change_7d ?? null,
      listed_at: p.listed_at ?? null,
      watchlist: Boolean(p.watchlist),
    })),
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = snapshot.as_of || new Date(0).toISOString();
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => {
      const tvl = Number.isFinite(p.tvl_usd) && p.tvl_usd > 0 ? p.tvl_usd : 0;
      const mult = categoryMultiple(p.category);
      const mom = momentum(p.change_7d);
      const fresh = freshness(p.listed_at, asOf);
      const spread = chainSpread(p.chains);
      const implied = Math.min(3 * tvl, tvl * mult * mom * fresh * spread);
      const row: BoardRow = {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: implied,
        tvl_usd: tvl,
        momentum: mom,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions,
        farm_steps: [],
      };
      row.farm_steps = farmSteps(p.category, row);
      return row;
    });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  });

  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
      rank -= 1;
    }
    rows[i]!.rank = rank;
  }

  return {
    board: rows,
    radar: { as_of: asOf, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'the board is empty';
  if (board.length < 1 || board.length > 4000) return `the board has ${board.length} rows`;
  const watch = snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug);
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.rank <= board[i - 1]!.rank) return `rank not strictly ordered at ${board[i]!.slug}`;
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `value not descending at ${board[i]!.slug}`;
  }
  for (const row of board) {
    if (!row.slug || !row.name || row.farm_steps.length < 6) return `row ${row.slug || '(blank)'} is incomplete`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
