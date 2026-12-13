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
  'Yield Aggregator': 1.1,
  'Money Market': 1.2,
  'Derivatives': 1.5,
  'Real World Assets': 1.3,
  'AI': 1.4,
  'Meme': 0.6,
};

const FALLBACK_MULTIPLE = 1.0;

/** Parse the sealed snapshot JSON into a typed shape. */
export function parseSnapshot(raw: string): {
  as_of: string;
  protocols: Array<Record<string, unknown>>;
  watchlist: unknown[];
} {
  const data = JSON.parse(raw) as {
    as_of?: string;
    protocols?: Array<Record<string, unknown>>;
    watchlist?: unknown[];
  };
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (!Array.isArray(data.protocols)) throw new Error('snapshot: protocols missing');
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '',
    protocols: data.protocols,
    watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
  };
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return 0;
}

function slugOf(p: Record<string, unknown>): string {
  if (typeof p.slug === 'string' && p.slug) return p.slug;
  if (typeof p.name === 'string' && p.name) return p.name;
  return '';
}

function watchSlug(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string' && o.slug) return o.slug;
    if (typeof o.name === 'string' && o.name) return o.name;
  }
  return '';
}

/** Freshness: protocols listed inside the last 90 days get a 1.15x bump. */
function freshness(p: Record<string, unknown>, asOf: string): number {
  const listed = typeof p.listed_at === 'string' ? p.listed_at : '';
  if (!listed || !asOf) return 1;
  const t = Date.parse(listed);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1;
  const days = (ref - t) / 86_400_000;
  if (days < 0 || days > 90) return 1;
  return 1.15;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(p: Record<string, unknown>): number {
  const chains = Array.isArray(p.chains) ? p.chains : [];
  const n = chains.length;
  if (n <= 1) return 1;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

/** Momentum: 1 + 0.9 * change_7d, floored at 0.2 so a crash cannot flip the sign. */
function momentum(p: Record<string, unknown>): number {
  const c = num(p.change_7d);
  return Math.max(0.2, 1 + 0.9 * c);
}

function categoryOf(p: Record<string, unknown>): string {
  const c = typeof p.category === 'string' ? p.category : '';
  return c || 'Other';
}

/** Farm steps written per category: concrete actions, evidence to collect, exit, bookkeeping. */
function farmSteps(category: string, p: Record<string, unknown>): string[] {
  const slug = slugOf(p);
  const base = [
    `Watch ${slug} on-chain for the emission announcement; screenshot the governance thread and the treasury address.`,
    `Deposit the smallest viable position in the protocol's main pool; record the apy and the share price at entry.`,
    `Collect the protocol's fee switch status and the fee_30d_usd from the dashboard; store the raw txs.`,
    `Track the validator or liquidity outflow for 7 days; note the daily net change in tvl_usd.`,
    `Set the exit: if tvl drops 15% week over week or the apy halves, withdraw and log the realized pnl.`,
    `Book the position in the ledger with the entry price, the apy, and the emission assumption.`,
  ];
  if (category === 'Dexes') {
    return [
      `Add concentrated liquidity to the ${slug} pool at the tightest range you can afford; record the fee_30d_usd.`,
      `Earn the swap fees for 14 days; screenshot the daily volume and the pool depth at your tick.`,
      `Watch for the ve-token or gauge announcement; note which pool gets the emissions weight.`,
      `Exit when the volume drops 30% from your entry week; withdraw and log the impermanent loss.`,
      `Rebalance the range only if the price moves more than 5% past your nearest tick.`,
      `Book the position with the entry price, the fee share, and the emission assumption.`,
    ];
  }
  if (category === 'Perp') {
    return [
      `Open a small long or short on ${slug} with 5x leverage or less; record the funding rate at entry.`,
      `Collect the funding payments daily; screenshot the apy and the open interest trend.`,
      `Watch the insurance fund and the liquidation queue for stress; note the daily volume.`,
      `Close the position when the funding rate flips sign for 3 days or the volume halves.`,
      `Log the realized pnl and the funding collected in the ledger.`,
      `Book the position with the entry price, the funding rate, and the emission assumption.`,
    ];
  }
  if (category === 'Restaking') {
    return [
      `Restake the smallest viable ETH or liquid staking token on ${slug}; record the apy and the slashing risk.`,
      `Collect the restaking rewards daily; screenshot the total value restaked and the AVS count.`,
      `Watch the slashing events and the validator exits; note the daily net change.`,
      `Exit when the apy drops below the base staking rate or the total value restaked falls 10%.`,
      `Log the realized pnl and the slashing exposure in the ledger.`,
      `Book the position with the entry price, the apy, and the emission assumption.`,
    ];
  }
  if (category === 'Lending') {
    return [
      `Supply the most liquid asset on ${slug}; record the supply apy and the utilization rate.`,
      `Collect the supply interest daily; screenshot the borrow demand and the health factor.`,
      `Watch for liquidation events and the bad debt ratio; note the daily volume.`,
      `Withdraw when the utilization drops below 30% or the supply apy halves.`,
      `Log the realized interest and the liquidation risk in the ledger.`,
      `Book the position with the entry price, the apy, and the emission assumption.`,
    ];
  }
  if (category === 'Liquid Staking') {
    return [
      `Stake the smallest viable ETH on ${slug}; record the staking apy and the unbonding time.`,
      `Collect the staking rewards daily; screenshot the total value staked and the validator count.`,
      `Watch for slashing events and the node operator exits; note the daily net change.`,
      `Exit when the apy drops below the base rate or the total value staked falls 10%.`,
      `Log the realized pnl and the slashing exposure in the ledger.`,
      `Book the position with the entry price, the apy, and the emission assumption.`,
    ];
  }
  return base;
}

/** Build the radar: score every protocol, rank strictly, cover the watchlist. */
export function buildRadar(snapshot: { as_of: string; protocols: Array<Record<string, unknown>>; watchlist: unknown[] }): {
  board: Array<Record<string, unknown>>;
  radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> };
} {
  const bySlug = new Map<string, Record<string, unknown>>();
  for (const p of snapshot.protocols) {
    const s = slugOf(p);
    if (s && !bySlug.has(s)) bySlug.set(s, p);
  }

  const wanted = snapshot.watchlist.map(watchSlug).filter((s) => s && bySlug.has(s));
  const seen = new Set<string>();
  const selected: Array<Record<string, unknown>> = [];
  for (const s of wanted) {
    if (seen.has(s)) continue;
    seen.add(s);
    selected.push(bySlug.get(s)!);
  }
  for (const p of snapshot.protocols) {
    const s = slugOf(p);
    if (s && !seen.has(s)) {
      seen.add(s);
      selected.push(p);
    }
  }

  const rows = selected.map((p) => {
    const tvl = num(p.tvl_usd);
    const multiple = CATEGORY_MULTIPLE[categoryOf(p)] ?? FALLBACK_MULTIPLE;
    const mom = momentum(p);
    const fresh = freshness(p, snapshot.as_of);
    const spread = chainSpread(p);
    const implied = tvl * multiple * mom * fresh * spread;
    const capped = Math.min(implied, 3 * tvl);
    return {
      slug: slugOf(p),
      name: typeof p.name === 'string' ? p.name : slugOf(p),
      category: categoryOf(p),
      chains: Array.isArray(p.chains) ? p.chains : [],
      tvl_usd: tvl,
      momentum: mom,
      implied_value_usd: capped,
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: typeof p.emissions === 'string' ? p.emissions : 'unknown',
      farm_steps: farmSteps(categoryOf(p), p),
    };
  });

  rows.sort((a, b) => (b.implied_value_usd as number) - (a.implied_value_usd as number));
  let prev = Infinity;
  let rank = 0;
  for (const r of rows) {
    rank++;
    if ((r.implied_value_usd as number) < prev) prev = r.implied_value_usd as number;
    else rank = rank - 1;
    r.rank = rank;
  }

  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    as_of: snapshot.as_of || 'n/a',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied: '3 x tvl' },
  };

  return { board: rows, radar: { rows, model } };
}

/** The gate: the board must be strictly ranked, cover the watchlist, and stay in range. */
export function boardIssue(board: Array<Record<string, unknown>>, snapshot: { watchlist: unknown[] }): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'board too large';
  let prev = Infinity;
  for (const r of board) {
    const v = r.implied_value_usd as number;
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'non-finite implied value';
    if (v > prev) return 'board not sorted';
    prev = v;
  }
  const wanted = snapshot.watchlist.map(watchSlug).filter((s) => s);
  const have = new Set(board.map((r) => r.slug as string));
  for (const s of wanted) {
    if (!have.has(s)) return `watchlist miss: ${s}`;
  }
  return null;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
export function dataScript(radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> }): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}
