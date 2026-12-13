// The value model and the board gate for token-radar-01. Pure functions of the sealed snapshot.
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
import { readFileSync } from 'node:fs';

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.6,
  Perp: 1.55,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Money Market': 1.2,
  'Real World': 0.9,
};

const FARM_STEPS: Record<string, string[]> = {
  Dexes: [
    'Open a small position on the pool with the deepest liquidity and note the exact spread you pay.',
    'Collect the fee share the protocol reports for your address and screenshot the claim page.',
    'Compare the fee share against the pool volume to see whether your capital earns its rent.',
    'Exit when the fee share falls below the gas you spend, and record the round trip cost.',
  ],
  Perp: [
    'Open the smallest notional position and keep it flat for a week to measure funding.',
    'Log every funding payment the protocol charges or pays, signed by the venue.',
    'Check the insurance fund balance against open interest before you add size.',
    'Close the position and write down the slippage you paid on the way out.',
  ],
  Restaking: [
    'Deposit the smallest accepted amount and enable one AVS at a time.',
    'Record the slashing conditions the AVS publishes and the penalty each one carries.',
    'Watch the EigenLayer dashboard for your share of the total value restaked.',
    'Withdraw when the penalty exceeds the yield, and keep the withdrawal receipt.',
  ],
  Lending: [
    'Supply the asset with the deepest borrow demand and note the utilization rate.',
    'Borrow against your supply at the smallest loan-to-value the protocol allows.',
    'Track the liquidation threshold and the liquidation penalty published by the pool.',
    'Repay the loan before the utilization spikes, and save the interest you earned.',
  ],
  'Liquid Staking': [
    'Stake the smallest amount the protocol accepts and note the unbonding period.',
    'Record the fee the protocol charges on every reward you claim.',
    'Compare the staking yield against the native chain yield before you add more.',
    'Unstake when the fee exceeds the yield, and keep the withdrawal proof.',
  ],
  Bridge: [
    'Move the smallest amount across the bridge and time the settlement.',
    'Record the fee and the slippage the bridge charges on the round trip.',
    'Check the canonical proof the bridge publishes for your transfer.',
    'Exit when the fee exceeds the yield you can earn on the destination chain.',
  ],
  Gaming: [
    'Play the smallest session the game allows and note the entry cost.',
    'Record the reward the game pays out and the time it takes to arrive.',
    'Check the token emission schedule the game publishes for its rewards.',
    'Stop playing when the reward drops below the cost of your session.',
  ],
  Yield: [
    'Deposit the smallest amount the vault accepts and note the strategy it runs.',
    'Record the fee the vault charges on every harvest.',
    'Compare the vault yield against the underlying strategy yield.',
    'Withdraw when the fee exceeds the extra yield, and keep the proof.',
  ],
  'Money Market': [
    'Supply the asset with the deepest demand and note the utilization.',
    'Borrow at the smallest loan-to-value the market allows.',
    'Track the liquidation threshold and the penalty the market publishes.',
    'Repay before utilization spikes and save the interest you earned.',
  ],
  'Real World': [
    'Fund the smallest position the protocol accepts and note the settlement time.',
    'Record the fee the protocol charges on every settlement.',
    'Compare the yield against the underlying asset yield.',
    'Exit when the fee exceeds the yield, and keep the settlement proof.',
  ],
};

function fallbackSteps(category: string): string[] {
  return [
    `Open the smallest position ${category} allows and note the entry cost.`,
    'Record the fee the protocol charges on every settlement.',
    'Compare the yield against the underlying asset yield.',
    'Exit when the fee exceeds the yield, and keep the proof.',
  ];
}

export interface Snapshot {
  as_of: string;
  protocols: {
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    mcap_usd: number | null;
    fee_30d_usd?: number | null;
    emissions?: number | null;
    watchlist?: boolean;
  }[];
}

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: protocols is not an array');
  }
  return parsed;
}

function num(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentum(change7d: number | null): number {
  const c = num(change7d);
  return 1 + 0.9 * c;
}

function freshness(asOf: string, listed: string | undefined): number {
  if (!listed) return 1.0;
  const asOfMs = Date.parse(asOf);
  const listedMs = Date.parse(listed);
  if (!Number.isFinite(asOfMs) || !Number.isFinite(listedMs)) return 1.0;
  const days = (asOfMs - listedMs) / 86_400_000;
  if (!Number.isFinite(days) || days < 0) return 1.0;
  return days <= 90 ? 1.15 : 1.0;
}

function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  return 1 + Math.min(n - 1, 4) * 0.03;
}

function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const tvl = num(p.tvl_usd);
  const base = tvl * categoryMultiple(p.category) * momentum(p.change_7d) * freshness(asOf, p.listed_at) * chainSpread(p.chains);
  const cap = tvl * 3;
  return Math.min(base, cap);
}

export function buildRadar(snapshot: Snapshot): { board: any[]; radar: any } {
  const asOf = snapshot.as_of ?? 'n/a';
  const watchlist = snapshot.protocols.filter((p) => p.watchlist === true);
  const rows = watchlist.map((p) => {
    const value = impliedValue(p, asOf);
    const steps = FARM_STEPS[p.category] ?? fallbackSteps(p.category);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains ?? [],
      rank: 0,
      implied_value_usd: value,
      tvl_usd: num(p.tvl_usd),
      momentum: momentum(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      farm_steps: steps,
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    as_of: asOf,
    rows: rows.length,
  };
  return { board: rows, radar: { rows, model } };
}

export function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export function boardIssue(board: any[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'board is empty';
  if (board.length > 4000) return 'board exceeds 4000 rows';
  const watch = snapshot.protocols.filter((p) => p.watchlist === true).map((p) => p.slug);
  const seen = new Set<string>();
  let prev = Infinity;
  for (const row of board) {
    if (!row || typeof row.slug !== 'string') return 'row has no slug';
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!watch.includes(row.slug)) return `row ${row.slug} is not on the watchlist`;
    if (typeof row.rank !== 'number' || row.rank < 1) return `row ${row.slug} has a bad rank`;
    if (row.implied_value_usd > prev) return `rank ${row.rank} is not strictly decreasing`;
    prev = row.implied_value_usd;
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing`;
  }
  return null;
}
