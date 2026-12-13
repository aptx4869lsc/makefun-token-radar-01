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
  'Liquid Restaking': 1.65,
  'Derivatives': 1.5,
};

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return String(o.slug ?? o.name ?? '');
  }
  return '';
}

export function parseSnapshot(raw: string): {
  protocols: Record<string, Record<string, unknown>>;
  watchlist: string[];
  as_of: string;
} {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = new Map<string, Record<string, unknown>>();
  const list = Array.isArray(data.protocols) ? data.protocols : [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const slug = slugOf(rec.slug ?? rec.name);
    if (slug) protocols.set(slug, rec);
  }
  const watchlist = (Array.isArray(data.watchlist) ? data.watchlist : []).map(slugOf).filter(Boolean);
  return { protocols, watchlist, as_of: String(data.as_of ?? '') };
}

function freshness(snapshot: { as_of: string }, listed: unknown): number {
  const days = Number(listed);
  if (!Number.isFinite(days) || days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function farmSteps(category: string, chains: unknown): string[] {
  const n = Array.isArray(chains) ? chains.length : 1;
  const base = [
    `Track ${category} TVL weekly; snapshot the number and the date so the implied value is auditable.`,
    `Collect fee_30d_usd from the protocol's own dashboard; reconcile it against on-chain data before you trust it.`,
    `Verify the chain count (${n}) by listing each deployment; a single-chain protocol carries less option value.`,
    `Watch for a token announcement in the docs, governance forum or team posts; log the first source that mentions it.`,
    `Set an exit: if implied value falls below 1.5 x TVL for two consecutive snapshots, stop farming and review.`,
    `Book the position: record entry TVL, category multiple and momentum so the next snapshot can reprice it.`,
  ];
  return base;
}

export function buildRadar(snapshot: { protocols: Map<string, Record<string, unknown>>; watchlist: string[]; as_of: string }): {
  board: Array<Record<string, unknown>>;
  radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> };
} {
  const rows: Array<Record<string, unknown>> = [];
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.get(slug);
    if (!p) continue;
    const tvl = num(p.tvl_usd);
    const change7d = num(p.change_7d);
    const category = String(p.category ?? 'Other');
    const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;
    const momentum = 1 + 0.9 * change7d;
    const fresh = freshness(snapshot, p.listed_days_ago);
    const spread = chainSpread(p.chains);
    let implied = tvl * multiple * momentum * fresh * spread;
    const cap = 3 * tvl;
    if (implied > cap) implied = cap;
    if (implied < 0) implied = 0;
    rows.push({
      slug,
      name: String(p.name ?? slug),
      category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      tvl_usd: tvl,
      momentum,
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      implied_value_usd: Math.round(implied),
      farm_steps: farmSteps(category, p.chains),
    });
  }
  rows.sort((a, b) => (b.implied_value_usd as number) - (a.implied_value_usd as number));
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && (rows[i]!.implied_value_usd as number) === (rows[i - 1]!.implied_value_usd as number)) {
      rank = rows[i - 1]!.rank as number;
    } else {
      rank = i + 1;
    }
    rows[i]!.rank = rank;
  }
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum_factor: 0.9,
    freshness_90d: 1.15,
    chain_spread: { two: 1.04, three: 1.08, five: 1.12 },
    cap_multiple: 3,
    as_of: snapshot.as_of,
  };
  return { board: rows, radar: { rows, model } };
}

export function boardIssue(board: Array<Record<string, unknown>>, snapshot: { watchlist: string[] }): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'too many rows';
  const seen = new Set<string>();
  for (const row of board) {
    const slug = String(row.slug ?? '');
    if (!slug || seen.has(slug)) return `duplicate or missing slug: ${slug}`;
    seen.add(slug);
    const rank = row.rank as number;
    if (!Number.isInteger(rank) || rank < 1) return `bad rank for ${slug}`;
    const implied = row.implied_value_usd as number;
    if (!Number.isFinite(implied) || implied < 0) return `bad implied value for ${slug}`;
    if (row.farm_steps.length < 6) return `too few farm steps for ${slug}`;
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if ((board[i]!.implied_value_usd as number) > (board[i - 1]!.implied_value_usd as number)) return 'board not sorted';
  }
  return null;
}

export function dataScript(radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
