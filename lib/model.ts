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
    emissions: number;
    change_7d: number;
    listed_at: string;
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
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

export interface Radar {
  rows: BoardRow[];
  model: string;
}

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * change7d;
}

function freshnessFactor(listedAt: string, asOf: string): number {
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(ref) || listed > ref) return 1.0;
  const days = (ref - listed) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length <= 1) return 1.0;
  if (chains.length === 2) return 1.05;
  return 1.1;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function farmStepsFor(category: string, row: BoardRow): string[] {
  const tvl = row.tvl_usd;
  const base = `Watch ${row.slug} on its home chain and on each bridged venue; log the daily TVL and fee_30d_usd into a sheet you own.`;
  const evidence = `Collect three on-chain receipts: the fee split, the emissions schedule, and the validator or keeper multisig that can change both.`;
  const exit = `Exit when the category multiple falls below ${categoryMultiple(category).toFixed(2)} or when TVL drops 20% from the snapshot's ${tvl.toLocaleString('en-US')} USD.`;
  const book = `Book the position at entry TVL and re-mark it weekly against this board's implied_value_usd of ${row.implied_value_usd.toLocaleString('en-US')} USD.`;
  const steps = [
    `${base} ${evidence}`,
    `Stake or supply the asset the protocol actually needs, sized so a 10% drawdown stays inside your risk budget.`,
    `Farm the emissions the protocol pays for liquidity, and route the claim through the cheapest gas chain in ${row.chains.join(', ')}.`,
    `Harvest fees weekly; compare the harvest against the snapshot's fee_30d_usd of ${row.fee_30d_usd.toLocaleString('en-US')} USD before you add size.`,
    `${exit} ${book}`,
    `Write a one-paragraph post-mortem naming the trigger you acted on, so the next board read is faster than this one.`,
  ];
  return steps.map((s) => clamp(s.length, 20, 600) ? s : s + ' Keep the evidence in the same folder as the sheet.');
}

function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const tvl = Math.max(0, p.tvl_usd);
  const mult = categoryMultiple(p.category);
  const mom = momentumFactor(clamp(p.change_7d, -0.5, 1));
  const fresh = freshnessFactor(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const raw = tvl * mult * mom * fresh * spread;
  return Math.min(raw, 3 * tvl);
}

export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) throw new Error('snapshot: missing protocols');
  return data;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const asOf = snapshot.as_of;
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const implied = impliedValue(p, asOf);
    const row: BoardRow = {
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
      farm_steps: [],
    };
    row.farm_steps = farmStepsFor(p.category, row);
    return row;
  });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i].implied_value_usd === rows[i - 1].implied_value_usd) {
      rank -= 1;
    }
    rows[i].rank = rank;
  }

  return { rows, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl' };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const wanted = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug) wanted.add(slug);
  }
  const seen = new Set<string>();
  let prev = Infinity;
  for (const row of board) {
    if (!row.slug || seen.has(row.slug)) return `duplicate or empty slug: ${row.slug}`;
    seen.add(row.slug);
    if (wanted.size && !wanted.has(row.slug)) return `row ${row.slug} is not on the watchlist`;
    if (row.rank < 1) return `rank below 1: ${row.slug}`;
    if (row.implied_value_usd > prev + 1e-9) return `rank order broken at ${row.slug}`;
    prev = row.implied_value_usd;
  }
  for (const slug of wanted) {
    if (!seen.has(slug)) return `watchlist row missing: ${slug}`;
  }
  if (board.length < 1 || board.length > 4000) return `board length ${board.length} outside 1..4000`;
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
