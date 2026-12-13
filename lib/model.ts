// The value model and the board gate for token-radar-01. Everything here is a pure function of the
// sealed snapshot: same bytes in, same bytes out, no clock, no randomness.
//
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
// The cap is what stops a small TVL protocol with a hot category from printing a fantasy number.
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
  'Liquid Restaking': 1.65,
  'Real World Assets': 1.25,
  'AI Agents': 1.4,
  'Prediction Markets': 1.5,
  'Data Availability': 1.3,
};

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string') return o.slug;
    if (typeof o.name === 'string') return o.name;
  }
  return '';
}

export interface Snapshot {
  as_of: string;
  protocols: Record<string, any>[];
  watchlist: unknown[];
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, any>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: String(data.as_of ?? ''), protocols, watchlist };
}

function freshness(ageDays: number): number {
  if (ageDays <= 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function momentum(change7d: number): number {
  const c = Math.max(-0.5, Math.min(2.0, change7d));
  return 1 + 0.9 * c;
}

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.2;
}

function farmStepsFor(category: string, p: Record<string, any>): string[] {
  const tvl = num(p.tvl_usd);
  const base = [
    `Open the ${category} position on ${p.name ?? 'the protocol'} and size it so a 30% adverse move does not force a liquidation; record the entry price and the date in a farm log.`,
    `Collect the on-chain evidence: the address of the position, the transaction hashes of the first three deposits, and the timestamp of the first block that credits you.`,
    `Track the fee_30d_usd and emissions fields weekly; if fee_30d_usd drops two weeks in a row, halve the position and note the reason in the log.`,
    `Set an exit: if the implied value crosses 2.5x tvl or the category multiple is revised down by the team, close half the position and bank the difference.`,
    `Re-lend or restake the proceeds into the same category only if the new rate is at least 1.2x the old one; otherwise hold stablecoin.`,
    `Write a one-paragraph post-mortem each quarter: what the protocol did, what you did, and what you would do differently next time.`,
  ];
  return base;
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

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: { rows: BoardRow[]; model: Record<string, unknown> } } {
  const watchSlugs = snapshot.watchlist.map(slugOf).filter(Boolean);
  const bySlug = new Map<string, Record<string, any>>();
  for (const p of snapshot.protocols) {
    const slug = String(p.slug ?? p.name ?? '');
    if (slug) bySlug.set(slug, p);
  }

  const rows: BoardRow[] = [];
  for (const slug of watchSlugs) {
    const p = bySlug.get(slug);
    if (!p) continue;
    const tvl = num(p.tvl_usd);
    const change7d = num(p.change_7d);
    const category = String(p.category ?? 'Other');
    const chains = Array.isArray(p.chains) ? p.chains.map(String) : [];
    const ageDays = num(p.age_days);
    const mult = categoryMultiple(category);
    const mom = momentum(change7d);
    const fresh = freshness(ageDays);
    const spread = chainSpread(chains);
    let implied = tvl * mult * mom * fresh * spread;
    const cap = tvl * 3;
    if (implied > cap) implied = cap;
    if (implied < 0) implied = 0;
    rows.push({
      slug,
      name: String(p.name ?? slug),
      category,
      chains,
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(mom * 1000) / 1000,
      fee_30d_usd: numOrNull(p.fee_30d_usd),
      emissions: numOrNull(p.emissions),
      farm_steps: farmStepsFor(category, p),
    });
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let lastVal = -1;
  let lastRank = 0;
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i].implied_value_usd;
    if (v !== lastVal) {
      rows[i].rank = i + 1;
      lastVal = v;
      lastRank = i + 1;
    } else {
      rows[i].rank = lastRank;
    }
  }

  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    as_of: snapshot.as_of,
    rows: rows.length,
  };
  return { board: rows, radar: { rows, model } };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  if (board.length > 4000) return 'board too large';
  const watchSlugs = snapshot.watchlist.map(slugOf).filter(Boolean);
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!watchSlugs.includes(r.slug)) return `slug not on watchlist ${r.slug}`;
    if (!Number.isFinite(r.implied_value_usd) || r.implied_value_usd < 0) return `bad implied ${r.slug}`;
  }
  for (const slug of watchSlugs) {
    if (!seen.has(slug)) return `missing slug ${slug}`;
  }
  let prev = Infinity;
  for (const r of board) {
    if (r.rank <= 0) return `bad rank ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank order broken at ${r.slug}`;
    prev = r.implied_value_usd;
  }
  return null;
}

export function dataScript(radar: { rows: BoardRow[]; model: Record<string, unknown> }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
