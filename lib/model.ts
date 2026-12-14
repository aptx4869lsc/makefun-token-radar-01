// The pricing model for token-radar-01. One transparent formula, no hidden weights:
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//
// momentum is the only term that can move a protocol two ranks in a week.
// freshness rewards protocols listed inside the last 90 days with 1.15x.
// chain spread is a small bonus for multi-chain deployments.
// the whole product is capped at 3 x tvl.
//
// Every number the dashboard shows comes from this module; nothing is precomputed.

import { join } from 'node:path';

export interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

export interface Protocol {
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

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.6,
  Perp: 1.5,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
};

const FRESH_DAYS = 90;
const FRESH_BONUS = 1.15;
const CAP_MULT = 3;

function num(v: unknown): number | null {
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) return null;
  return v;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return str(w.slug) || str(w.name) || '';
}

function daysSince(asOf: string, listed: string | null): number | null {
  if (!listed) return null;
  const a = Date.parse(asOf);
  const b = Date.parse(listed);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (a - b) / 86_400_000);
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, '1970-01-01T00:00:00Z'),
    protocols: protocols.map((p) => ({
      slug: str(p.slug),
      name: str(p.name, p.slug),
      category: str(p.category, 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map((c) => str(c)).filter(Boolean) : [],
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions_usd: num(p.emissions_usd),
      change_7d: num(p.change_7d),
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    })),
    watchlist,
  };
}

function categoryMultiple(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * change7d;
}

function freshnessFactor(days: number | null): number {
  if (days === null) return 1.0;
  return days <= FRESH_DAYS ? FRESH_BONUS : 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length <= 1) return 1.0;
  if (chains.length === 2) return 1.05;
  return 1.1;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const product =
    tvl *
    categoryMultiple(p.category) *
    momentumFactor(p.change_7d) *
    freshnessFactor(daysSince(asOf, p.listed_at)) *
    chainSpread(p.chains);
  const cap = tvl * CAP_MULT;
  return Math.min(product, cap);
}

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd === null ? 'unknown TVL' : `$${Math.round(p.tvl_usd).toLocaleString('en-US')} TVL`;
  const base = [
    `${p.name} (${p.slug}) sits in ${cat} with ${tvl}. Open the protocol's own dashboard and record the TVL, the 30-day fee and the chain count before you commit a single dollar.`,
    `Watch the ${cat} category multiple: this model prices ${cat} at ${categoryMultiple(cat).toFixed(2)}x TVL, so a multiple that moves 0.1 changes the implied value by ~${Math.round(tvl * 0.1).toLocaleString('en-US')} dollars.`,
  ];
  const evidence = [
    `Collect the evidence the board cannot see: the protocol's governance page, the emissions schedule, and the fee switch status. Screenshot each and file them under the slug.`,
    `Track the 7-day change: momentum is the only term that can move this protocol two ranks in a week. A ${p.change_7d === null ? 'null' : (p.change_7d * 100).toFixed(1) + '%'} move is the whole trade.`,
  ];
  const exit = [
    `Exit when the implied value falls below ${Math.round(impliedValue(p, '1970-01-01T00:00:00Z') * 0.8).toLocaleString('en-US')} dollars or the TVL drops 20% week over week; book the loss and write the reason in the dossier.`,
    `Farm the pre-token position: deposit the blue-chip asset the protocol farms, claim the emissions daily, and rebalance only when the chain spread bonus flips.`,
  ];
  return [...base, ...evidence, ...exit];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const wanted = new Set(snapshot.watchlist.map(slugOf).filter(Boolean));
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => wanted.has(p.slug))
    .map((p) => {
      const value = impliedValue(p, snapshot.as_of);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
 chains: p.chains,
        rank: 0,
        implied_value_usd: Math.round(value),
        tvl_usd: p.tvl_usd,
        momentum: p.change_7d === null ? null : Math.round(p.change_7d * 1000) / 10,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions_usd,
        farm_steps: farmSteps(p),
      };
    });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  });

  let rank = 0;
  let prev: number | null = null;
  for (const row of rows) {
    if (prev === null || row.implied_value_usd !== prev) rank = rank + 1;
    row.rank = rank;
    prev = row.implied_value_usd;
  }

  const radar: Radar = {
    as_of: snapshot.as_of,
    model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    rows,
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  if (board.length < 100 || board.length > 4000) return `board length ${board.length} outside 100..4000`;
  const wanted = snapshot.watchlist.map(slugOf).filter(Boolean);
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of wanted) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  let prev = Infinity;
  for (const row of board) {
    if (!Number.isFinite(row.implied_value_usd)) return `non-finite value at rank ${row.rank}`;
    if (row.implied_value_usd > prev) return `rank ${row.rank} rises above rank ${row.rank - 1}`;
    prev = row.implied_value_usd;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
