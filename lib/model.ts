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
  'Prediction Market': 1.4,
  'Money Market': 1.25,
  'Real World Assets': 1.3,
};

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

export function parseSnapshot(raw: string): any {
  const snap = JSON.parse(raw) as any;
  if (!snap || typeof snap !== 'object') throw new Error('snapshot is not an object');
  if (!Array.isArray(snap.protocols)) snap.protocols = [];
  if (!Array.isArray(snap.watchlist)) snap.watchlist = [];
  if (typeof snap.as_of !== 'string') snap.as_of = '1970-01-01T00:00:00Z';
  return snap;
}

function slugOf(p: any): string {
  const w = typeof p === 'string' ? p : (p && (p.slug || p.name)) || '';
  return String(w);
}

function freshness(asOf: string, listed: string | undefined): number {
  if (!listed) return 1.0;
  const t = Date.parse(listed);
  const base = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(base)) return 1.0;
  const days = (base - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function farmSteps(category: string, p: any): string[] {
  const slug = slugOf(p);
  const base = `Watch ${slug} on its official dashboard; record tvl_usd and the 7-day change weekly.`;
  const evidence = `Collect on-chain proof: the pool or vault address, the fee address, and the last 30 days of fee_30d_usd from the protocol's own stats page.`;
  const exit = `Exit if tvl falls 20% week over week, or if the team announces a token without a lockup schedule.`;
  const book = `Book the entry at the snapshot's implied value; re-price only on new tvl or a new category multiple.`;
  const cat: Record<string, string> = {
    Dexes: `Add liquidity to the deepest pool on ${slug}; harvest fees daily and compound them into the position.`,
    Perp: `Open a small perp position on the base asset; keep leverage under 3x and log funding rate every 8 hours.`,
    Restaking: `Restake ETH on ${slug}; track the AVS rewards and the slashing risk in a spreadsheet.`,
    Lending: `Deposit the base asset into the ${slug} money market; borrow against it only when the rate is under 5%.`,
    'Liquid Staking': `Stake ETH through ${slug}; compound the LST rewards weekly and watch the depeg risk.`,
    Bridge: `Bridge a small amount across chains on ${slug}; measure the actual latency and the fee before scaling.`,
    Gaming: `Play the ${slug} beta; log the daily active users and the in-game economy sinks.`,
  };
  const action = cat[category] ?? `Run the ${slug} testnet campaign; complete the quests and keep the proof of participation.`;
  return [base, action, evidence, exit, book, `Review the ${slug} board row every Monday; update the implied value only with new data.`];
}

export function buildRadar(snapshot: any): { board: any[]; radar: any } {
  const asOf = str(snapshot.as_of);
  const bySlug = new Map<string, any>();
  for (const p of snapshot.protocols as any[]) bySlug.set(slugOf(p), p);

  const rows: any[] = [];
  const seen = new Set<string>();
  for (const w of snapshot.watchlist as any[]) {
    const key = slugOf(w);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const p = bySlug.get(key);
    if (!p) continue;
    const category = str(p.category, 'Other');
    const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;
    const tvl = num(p.tvl_usd);
    const change7d = num(p.change_7d);
    const momentum = 1 + 0.9 * change7d;
    const fresh = freshness(asOf, typeof p.listed_at === 'string' ? p.listed_at : undefined);
    const spread = chainSpread(p.chains);
    const mcap = num(p.mcap_usd);
    let implied = tvl * multiple * momentum * fresh * spread;
    if (mcap > 0 && implied > 3 * mcap) implied = 3 * mcap;
    if (implied > 3 * tvl) implied = 3 * tvl;
    if (implied < 0) implied = 0;
    rows.push({
      slug: key,
      name: str(p.name, key),
      category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      tvl_usd: tvl,
      momentum,
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      implied_value_usd: Math.round(implied),
      farm_steps: farmSteps(category, p),
    });
  }

  rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : 1));
  let prev = -1;
  let prevVal = NaN;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (i > 0 && r.implied_value_usd === prevVal) r.rank = prev;
    else { r.rank = i + 1; prev = i + 1; }
    prevVal = r.implied_value_usd;
  }

  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 * change_7d',
    freshness: '1.15 if listed within 90 days, 1.05 within 365 days, else 1.0',
    chain_spread: '1.0 / 1.03 / 1.05 / 1.08 by chain count',
    cap: '3 x tvl, and 3 x mcap when mcap is known',
    as_of: asOf,
  };
  return { board: rows, radar: { rows, model } };
}

export function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export function boardIssue(board: any[], snapshot: any): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'board is empty';
  if (board.length < 100 || board.length > 4000) return `board rows ${board.length} (want 100-4000)`;
  const seen = new Set<string>();
  for (const w of snapshot.watchlist as any[]) {
    const key = slugOf(w);
    if (key && !seen.has(key)) seen.add(key);
  }
  const got = new Set(board.map((r) => r && r.slug));
  for (const key of seen) if (!got.has(key)) return `board misses watchlist slug ${key}`;
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (!r || typeof r.slug !== 'string') return `row ${i} has no slug`;
    if (typeof r.implied_value_usd !== 'number') return `row ${i} has no implied_value_usd`;
    if (r.implied_value_usd > prev) return `row ${i} breaks rank order`;
    prev = r.implied_value_usd;
  }
  return null;
}
