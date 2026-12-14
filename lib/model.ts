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
  as_of: string;
  model: string;
  rows: BoardRow[];
}

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.25,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * change7d;
}

function freshnessFactor(listedAt: string, asOf: string): number {
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1;
  const days = (ref - t) / 86_400_000;
  if (days < 0) return 1;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.1;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1;
}

function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const base = p.tvl_usd * categoryMultiple(p.category) * momentumFactor(p.change_7d) * freshnessFactor(p.listed_at, asOf) * chainSpread(p.chains);
  return Math.min(base, 3 * p.tvl_usd);
}

function slugOf(w: { slug: string } | string): string {
  if (typeof w === 'string') return w;
  return w.slug || w.name || '';
}

function farmStepsFor(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category;
  const steps: string[] = [];
  if (cat === 'Dexes') {
    steps.push('Open the pool page and record the 7-day volume and the fee tier in a sheet.');
    steps.push('Deposit the two-sided liquidity the pool asks for, keeping a receipt of the tx id.');
    steps.push('Collect the LP position id and the accrued fees every 24 hours for 14 days.');
    steps.push('Watch the pool depth; exit when the depth drops below 60% of entry or the fee tier changes.');
    steps.push('Log the exit price and the realized fee per dollar deposited.');
    steps.push('Write the final number into the dossier: fees earned, impermanent loss, net return.');
  } else if (cat === 'Perp') {
    steps.push('Fund the account with the smallest amount the venue accepts and note the funding rate sign.');
    steps.push('Open a position sized so a 10% move costs less than 2% of the account.');
    steps.push('Record the funding rate every 8 hours and roll the position before expiry.');
    steps.push('Close when the funding rate turns persistently negative against the position.');
    steps.push('Rebalance the collateral if the maintenance margin passes 50% of the account.');
    steps.push('Book the result: funding paid or received, fees, and the net PnL per dollar risked.');
  } else if (cat === 'Restaking') {
    steps.push('Read the slashing conditions and the AV list before depositing anything.');
    steps.push('Deposit the smallest amount that activates the validator and record the deposit tx.');
    steps.push('Track the AV rewards weekly and the operator uptime daily for 30 days.');
    steps.push('Exit an AV when its reward share falls below the median of the AV list.');
    steps.push('Withdraw when the unbonding period ends, keeping the withdrawal proof.');
    steps.push('Tally the net rewards against the slashing risk taken and write it down.');
  } else if (cat === 'Lending') {
    steps.push('Supply the asset with the deepest borrow demand and note the utilization rate.');
    steps.push('Record the supply APY daily for 14 days and the borrow APY beside it.');
    steps.push('Borrow against the supplied collateral at a loan-to-value under 50%.');
    steps.push('Repay the borrow when the utilization passes 90% or the APY inverts.');
    steps.push('Withdraw the supply when the net APY drops below the risk-free rate you set.');
    steps.push('Close the loop: interest earned minus the liquidation risk taken.');
  } else if (cat === 'Liquid Staking') {
    steps.push('Stake the smallest amount that earns the full rate and record the validator id.');
    steps.push('Track the staking APY and the commission every 7 days for 60 days.');
    steps.push('Delegate to a different validator if the commission exceeds the median by 20%.');
    steps.push('Unstake when the commission passes your threshold or the rate halves.');
    steps.push('Wait out the unbonding period and withdraw the principal plus rewards.');
    steps.push('Write the net rate earned against the lockup you accepted.');
  } else if (cat === 'Bridge') {
    steps.push('Send the smallest amount across the bridge and time the transfer end to end.');
    steps.push('Record the bridge fee and the arrival time on the destination chain.');
    steps.push('Repeat the transfer three times to measure the variance in time and fee.');
    steps.push('Exit when the bridge fee exceeds 0.5% of the amount or the time passes 30 minutes.');
    steps.push('Compare the result with the next bridge on the same route.');
    steps.push('Log the cheaper route and the fee you saved per transfer.');
  } else if (cat === 'Gaming') {
    steps.push('Play the trial mode and record the session length and the reward rate.');
    steps.push('Deposit the smallest amount the game accepts and note the withdrawal rules.');
    steps.push('Track the daily reward and the token price for 14 days.');
    steps.push('Stop when the reward rate halves or the withdrawal queue passes 48 hours.');
    steps.push('Withdraw the principal and the rewards in one transaction.');
    steps.push('Write the net return against the time spent playing.');
  } else {
    steps.push('Read the product docs and note the reward source and the emission schedule.');
    steps.push('Deposit the smallest amount that qualifies for the reward and record the tx.');
    steps.push('Track the reward accrual daily for 14 days.');
    steps.push('Exit when the reward rate drops below the threshold you set at entry.');
    steps.push('Withdraw the principal and the accrued rewards.');
    steps.push('Write the net return and the risk taken into the dossier.');
  }
  return steps;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) throw new Error('snapshot: protocols must be an array');
  if (!data.as_of) throw new Error('snapshot: as_of missing');
  return data;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const watch = new Set(snapshot.watchlist.map(slugOf));
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => watch.has(p.slug))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: momentumFactor(p.change_7d),
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmStepsFor(p),
    }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  let rank = 0;
  let prev: number | null = null;
  for (const row of rows) {
    rank += 1;
    if (prev !== null && row.implied_value_usd === prev) rank -= 1;
    row.rank = rank;
    prev = row.implied_value_usd;
  }

  return { as_of: snapshot.as_of, model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows };
}

export function boardIssue(board: Radar, snapshot: Snapshot): string | null {
  const watch = new Set(snapshot.watchlist.map(slugOf));
  const seen = new Set<string>();
  if (board.rows.length < 1) return 'board is empty';
  if (board.rows.length > 4000) return 'board has more than 4000 rows';
  let prevRank = 0;
  let prevValue = Number.POSITIVE_INFINITY;
  for (const row of board.rows) {
    if (!watch.has(row.slug)) return `row ${row.slug} is not on the watchlist`;
    if (seen.has(row.slug)) return `row ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== prevRank + 1) return `rank gap at ${row.slug}`;
    if (row.implied_value_usd > prevValue) return `rank order broken at ${row.slug}`;
    prevRank = row.rank;
    prevValue = row.implied_value_usd;
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })}\n`;
}
