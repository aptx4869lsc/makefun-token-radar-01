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
    fee_30d_usd: number | null;
    emissions_usd: number | null;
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
};

function multipleFor(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function num(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function nullNum(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function freshness(asOf: string, listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const base = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(base)) return 1.0;
  const days = (base - listed) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function momentumOf(change7d: number | null): number {
  const c = num(change7d);
  return 1 + 0.9 * c;
}

function farmStepsFor(category: string, slug: string): string[] {
  const base = [
    `Watch ${slug}: record the category multiple (${multipleFor(category).toFixed(2)}x) and the TVL baseline in a spreadsheet, dated from snapshot.as_of, so any later claim can be checked against the same number.`,
    `Collect the on-chain evidence: TVL, 30-day fees and emissions from the protocol's own dashboard and the chain explorers, saved as JSON with the block height and the fetch date.`,
    `Track the 7-day change: if momentum turns negative for two consecutive snapshots, mark the row as cooling and stop adding exposure until it recovers.`,
    `Farm the base first: deposit only what you can lose, in the deepest pool of the category, and withdraw the rewards every week instead of compounding them.`,
    `Exit condition: take profit at 1.5x the entry implied value, or cut the position at a 20% drawdown from the entry TVL, whichever comes first.`,
    `Bookkeeping: log every deposit, withdrawal and reward in the same sheet, one row per action, so the realised multiple can be compared with the model's implied value.`,
  ];
  return base;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  return {
    as_of: String(data.as_of ?? ''),
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: nullNum(p.tvl_usd),
      mcap_usd: nullNum(p.mcap_usd),
      fee_30d_usd: nullNum(p.fee_30d_usd),
      emissions_usd: nullNum(p.emissions_usd),
      change_7d: nullNum(p.change_7d),
      listed_at: p.listed_at == null ? null : String(p.listed_at),
      watchlist: Boolean(p.watchlist),
    })),
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = snapshot.as_of;
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => {
      const tvl = num(p.tvl_usd);
      const mcap = num(p.mcap_usd);
      const momentum = momentumOf(p.change_7d);
      const implied = Math.min(
        3 * tvl,
        tvl * multipleFor(p.category) * momentum * freshness(asOf, p.listed_at) * chainSpread(p.chains),
      );
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: implied,
        tvl_usd: nullNum(p.tvl_usd),
        momentum: nullNum(p.change_7d),
        fee_30d_usd: nullNum(p.fee_30d_usd),
        emissions: nullNum(p.emissions_usd),
        farm_steps: farmStepsFor(p.category, p.slug),
      };
    });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  });

  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i - 1].implied_value_usd > rows[i].implied_value_usd) {
      rank = i + 1;
    }
    rows[i].rank = rank;
  }

  return {
    board: rows,
    radar: { as_of: asOf, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'the board is empty';
  if (board.length < 1 || board.length > 4000) return `the board has ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!row.slug || !slugs.has(row.slug)) return `row ${row.rank} names an unknown slug`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== 6) return `row ${row.rank} needs 6 farm steps`;
    for (const step of row.farm_steps) {
      const len = typeof step === 'string' ? step.length : 0;
      if (len < 20 || len > 600) return `row ${row.rank} has a farm step of ${len} chars`;
    }
  }
  for (const p of snapshot.protocols) {
    if (p.watchlist && !seen.has(p.slug)) return `watchlist slug ${p.slug} is missing from the board`;
  }
  let prev = Infinity;
  for (const row of board) {
    if (row.implied_value_usd > prev) return `rank ${row.rank} is not sorted`;
    prev = row.implied_value_usd;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
