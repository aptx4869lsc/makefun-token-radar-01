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
    fee_30d_usd: number;
    emissions: string;
    change_7d: number;
    listed_at: string;
  }[];
  watchlist: { slug: string }[];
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
  fee_30d_usd: number;
  emissions: string;
  farm_steps: string[];
}

export interface Radar {
  rows: BoardRow[];
  model: {
    formula: string;
    category_multiples: Record<string, number>;
    caps: { max_multiple: number };
    as_of: string;
  };
}

const CATEGORY_MULTIPLES: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Index: 1.05,
};

const MAX_MULTIPLE = 3;
const FRESHNESS_DAYS = 90;
const FRESHNESS_BONUS = 1.15;

export function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLES[category] ?? 1.0;
}

export function momentumFactor(change7d: number): number {
  return 1 + 0.9 * change7d;
}

export function freshnessFactor(listedAt: string, asOf: string): number {
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(ref)) return 1.0;
  const days = (ref - listed) / 86_400_000;
  if (days < 0 || days > FRESHNESS_DAYS) return 1.0;
  return FRESHNESS_BONUS;
}

export function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.05;
  if (n === 3) return 1.1;
  return 1.15;
}

export function impliedValue(row: {
  tvl_usd: number;
  category: string;
  change_7d: number;
  listed_at: string;
  chains: string[];
}, asOf: string): number {
  const base = row.tvl_usd * categoryMultiple(row.category);
  const mom = momentumFactor(row.change_7d);
  const fresh = freshnessFactor(row.listed_at, asOf);
  const spread = chainSpread(row.chains);
  const raw = base * mom * fresh * spread;
  const cap = row.tvl_usd * MAX_MULTIPLE;
  return Math.min(raw, cap);
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot missing protocols or watchlist');
  }
  return data;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const asOf = snapshot.as_of;
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    rank: 0,
    implied_value_usd: impliedValue(p, asOf),
    tvl_usd: p.tvl_usd,
    momentum: momentumFactor(p.change_7d),
    fee_30d_usd: p.fee_30d_usd,
    emissions: p.emissions,
    farm_steps: farmStepsFor(p.category),
 }));
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug.localeCompare(b.slug);
  });
  rows.forEach((r, i) => { r.rank = i + 1; });
  return {
    rows,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_multiples: CATEGORY_MULTIPLES,
      caps: { max_multiple: MAX_MULTIPLE },
      as_of: asOf,
    },
  };
}

export function farmStepsFor(category: string): string[] {
  const base = [
    `Collect the protocol's on-chain fee and TVL history for the last 30 days from its dashboard and subgraph.`,
    `Verify the category multiple (${categoryMultiple(category).toFixed(2)}x) against the snapshot's category field.`,
    `Record the 7-day change in TVL and compute momentum as 1 + 0.9 * change_7d.`,
    `Check the chain spread bonus by counting distinct chains in the snapshot's chains array.`,
    `Write down the exit condition: implied value falls below 1.5x TVL or momentum turns negative for 3 days.`,
    `Log the entry in a spreadsheet with timestamp from snapshot.as_of, not wall clock.`,
  ];
  return base;
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) {
    if (!slugs.has(r.slug)) return `unknown slug ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) return `farm_steps not 6 for ${r.slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].rank !== board[i - 1].rank + 1) return `rank gap at ${board[i].slug}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
