// The pricing model for token-radar-01.
//
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
// Every term is read off the snapshot, so the same snapshot always yields the same board.

export interface Snapshot {
  as_of: string;
  protocols: { slug: string; name: string; category: string; chains: string[]; tvl_usd: number; fee_30d_usd: number; emissions: string; change_7d: number; listed_at: string }[];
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
  model: { formula: string; category_multiples: Record<string, number>; caps: { implied: number } };
}

const CATEGORY_MULTIPLES: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
};

const FARM_STEPS: Record<string, string[]> = {
  Dexes: [
    'Open a small LP position on the deepest pool and record the initial share price.',
    'Collect the daily fee split and note which side of the pool pays more.',
    'Track the pool depth weekly; if depth halves, exit before the fee follows.',
    'Watch the emissions schedule; stop adding liquidity when emissions end.',
    'Compare the pool fee against the same pair on the next chain.',
    'Exit when the annualised fee is below the risk of impermanent loss.',
  ],
  Perp: [
    'Fund a small account and place one maker order on the lowest-spread market.',
    'Record the funding rate every hour for a week.',
    'Note the open interest trend; rising OI with flat funding is a warning.',
    'Compare maker fills against taker fills on the same size.',
    'Check the insurance fund balance weekly.',
    'Exit when funding turns persistently negative against your side.',
  ],
  Restaking: [
    'Deposit the smallest accepted amount and enable one AVS at a time.',
    'Record the slashing conditions of each AVS before enabling it.',
    'Track the EigenLayer TVL weekly against your own balance.',
    'Watch the withdrawal queue length; a long queue means slow exit.',
    'Compare the AVS fee share against the restaking yield.',
    'Exit when the AVS fee share drops below the operating cost.',
  ],
  Lending: [
    'Supply the smallest accepted amount of the most liquid asset.',
    'Record the utilisation rate daily for a week.',
    'Borrow against it at the lowest LTV and repay immediately.',
    'Track the health factor of a small borrower position.',
    'Compare the supply rate against the same asset on the next chain.',
    'Exit when utilisation exceeds 90% and the rate curve steepens.',
  ],
  'Liquid Staking': [
    'Stake the minimum amount and receive the liquid token.',
    'Record the exchange rate daily and compare it to the native asset.',
    'Use the liquid token in one LP to measure the real yield.',
    'Track the validator set size and the average commission.',
    'Compare the staking yield against the inflation rate.',
    'Exit when the exchange rate diverges from the native asset by more than 1%.',
  ],
  Bridge: [
    'Bridge the smallest amount and record the arrival time.',
    'Compare the arrival time against the bridge fee.',
    'Track the bridge volume weekly against the total TVL.',
    'Check the multisig signer count and the timelock length.',
    'Compare the bridge fee against the next bridge on the same route.',
    'Exit when the bridge volume drops below the operating cost.',
  ],
  Gaming: [
    'Play the smallest session and record the token earned.',
    'Track the daily active users weekly.',
    'Compare the token emission against the actual gameplay time.',
    'Watch the treasury balance and the team vesting schedule.',
    'Check the secondary market liquidity of the earned token.',
    'Exit when the daily active users fall below 10% of the peak.',
  ],
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLES[category] ?? 1.0;
}

function momentum(change7d: number): number {
  return 1 + 0.9 * change7d;
}

function freshness(listedAt: string, asOf: string): number {
  const listed = new Date(listedAt).getTime();
  const asOfTime = new Date(asOf).getTime();
  if (Number.isNaN(listed) || Number.isNaN(asOfTime)) return 1.0;
  const days = (asOfTime - listed) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length >= 3) return 1.1;
  if (chains.length === 2) return 1.05;
  return 1.0;
}

function impliedValue(row: Snapshot['protocols'][number], asOf: string): number {
  const base = row.tvl_usd * categoryMultiple(row.category);
  const value = base * momentum(row.change_7d) * freshness(row.listed_at, asOf) * chainSpread(row.chains);
  const cap = 3 * row.tvl_usd;
  return Math.min(value, cap);
}

function farmSteps(category: string): string[] {
  return FARM_STEPS[category] ?? FARM_STEPS['Dexes'];
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot must carry protocols and watchlist');
  }
  return data;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const watchSlugs = new Set(snapshot.watchlist.map((w) => (typeof w === 'string' ? w : w.slug)));
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => watchSlugs.has(p.slug))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: momentum(p.change_7d),
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p.category),
    }));

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevValue = -1;
  rows.forEach((row, i) => {
    if (row.implied_value_usd === prevValue) {
      row.rank = prev;
    } else {
      row.rank = i + 1;
      prev = i + 1;
      prevValue = row.implied_value_usd;
    }
  });

  return {
    rows,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_multiples: CATEGORY_MULTIPLES,
      caps: { implied: 3 },
    },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const watchSlugs = new Set(snapshot.watchlist.map((w) => (typeof w === 'string' ? w : w.slug)));
  const seen = new Set<string>();
  let prevValue = Infinity;
  for (const row of board) {
    if (!watchSlugs.has(row.slug)) return `row ${row.slug} is not on the watchlist`;
    if (seen.has(row.slug)) return `row ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.implied_value_usd > prevValue) return `row ${row.slug} breaks the rank order`;
    prevValue = row.implied_value_usd;
  }
  if (seen.size !== watchSlugs.size) return 'the board does not cover the watchlist';
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
