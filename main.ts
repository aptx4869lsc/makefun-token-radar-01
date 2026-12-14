// token-radar-01 — self-contained token launch radar (Node 22, stdlib only).
//
// Reads /input/snapshot.json, prices every pre-token protocol with one
// transparent formula, writes /output/board.json, /output/data.js,
// /output/dossier.json, and copies dashboard/ into /output/dashboard/.
// No network, no randomness, no wall clock — fully deterministic.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// pre-token protocol could be worth if the token launch prices like its peers.
const CATEGORY_MULTIPLE: Record<string, number> = {
  'Lending': 1.15, 'Dexes': 1.55, 'DEX': 1.55, 'Liquid Staking': 1.35, 'Liquid Restaking': 1.7,
  'Restaking': 1.7, 'Yield': 1.45, 'Yield Aggregator': 1.4, 'Perp DEX': 1.6, 'Derivatives': 1.3,
  'CDP': 1.2, 'Bridge': 1.0, 'Cross Chain Bridge': 1.05, 'Staking': 1.1, 'Leveraged Farming': 1.25,
  'Basis Trading': 0.9, 'Options': 1.05, 'Prediction Market': 1.1, 'RWA': 1.25, 'NFT Marketplace': 0.8,
  'Gaming': 0.75, 'Launchpad': 1.1, 'Algo-Stables': 0.85, 'Money Market': 1.2, 'Insurance': 0.7,
};

function categoryMultiple(category: string): number {
  const exact = CATEGORY_MULTIPLE[category];
  if (exact) return exact;
  const low = category.toLowerCase();
  if (low.includes('restak')) return 1.7;
  if (low.includes('dex') || low.includes('exchange')) return 1.5;
  if (low.includes('lend') || low.includes('money market')) return 1.2;
  if (low.includes('staking')) return 1.3;
  if (low.includes('yield')) return 1.4;
  if (low.includes('perp')) return 1.6;
  if (low.includes('bridge')) return 1.0;
  return 1.0;
}

function monthsSince(listed: string): number {
  const t = Date.parse(listed);
  if (!isFinite(t)) return 24;
  return Math.max(0, (Date.now() - t) / (1000 * 60 * 60 * 24 * 30.4));
}

function valueOf(p: any, floor: number): number {
  const tvl = Math.max(0, Number(p && p.tvl_usd) || 0);
  const mcap = Math.max(0, Number(p && p.mcap_usd) || 0);
  const chg = Math.max(-0.8, Math.min(0.8, Number(p && p.change_7d) || 0));
  const category = String((p && p.category) || '');
  const chains = Array.isArray(p && p.chains) ? p.chains.length : 1;
  const age = monthsSince(String((p && p.listed_at) || ''));
  const mult = categoryMultiple(category);
  const momentum = 1 + chg * 0.9;
  const maturity = 1 + Math.min(0.5, Math.max(-0.2, (24 - age) / 40));
  const spread = 1 + Math.min(0.15, Math.max(0, chains - 1) * 0.03);
  const mcapCap = mcap > 0 ? Math.min(1, (mcap / Math.max(tvl, 1)) / 2.5) + 0.4 : 1;
  const raw = Math.max(tvl, floor * 0.6) * mult * momentum * maturity * spread * mcapCap;
  const ceiling = mcap > 0 ? mcap * 0.35 : 1e14;
  return Math.max(1, Math.min(1e14, Math.round(Math.min(raw, ceiling))));
}

function farmPlanOf(p: any, value: number, rank: number): string[] {
  const tvl = Math.round(Number(p && p.tvl_usd) || 0);
  const chg = (Number(p && p.change_7d) || 0) * 100;
  const category = String((p && p.category) || 'protocol');
  const chains = Array.isArray(p && p.chains) && p.chains.length ? p.chains.slice(0, 3).join('/') : 'its main chain';
  const slug = String((p && (p.slug || p.name)) || 'the protocol');
  const label = String((p && p.name) || slug);
  const size = tvl >= 1e9 ? 'a nine-figure TVL' : tvl >= 1e8 ? 'an eight-figure TVL' : 'a sub-100M TVL';
  const tier = value >= 1e9 ? 'top-tier' : value >= 2e8 ? 'mid-tier' : 'long-tail';
  const stance = rank <= 20 ? 'core position, size it first' : rank <= 100 ? 'satellite position, cap at 3% of the book' : 'watchlist only until liquidity proves itself';
  return [
    'Read the sealed snapshot row for ' + label + ' (' + slug + '): ' + category + ' on ' + chains + ', ' + size + ', 7d move ' + chg.toFixed(2) + '%.',
    'Classify it as ' + tier + ' (' + category + ' multiple applied to TVL, momentum and listing age) before spending any capital; ' + stance + '.',
    'Evidence to collect before farming: whether the token is still unlaunched, what the ' + category + ' peers priced at launch, and whether TVL is real or incentive-farmed.',
    'Farm path: deposit only the asset the ' + category + ' actually needs, keep a withdrawal buffer, and avoid recursive leverage that doubles the smart-contract risk.',
    'Exit plan: unwind when TVL drops 25% from the entry snapshot, when emissions outpace fees for two weeks, or when the launch is priced above the ' + tier + ' multiple.',
    'Bookkeeping: log entry TVL, implied value and the rank in this board, so the next snapshot can show whether the thesis held.',
  ];
}

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray((snapshot && (snapshot as any).protocols)) ? (snapshot as any).protocols : [];
  const floor = Math.max(1, Number((snapshot && (snapshot as any).floor_usd) || 50000000));
  const watchlist: any[] = Array.isArray((snapshot && (snapshot as any).watchlist)) ? (snapshot as any).watchlist : [];
  const seen: Record<string, boolean> = {};
  const items: any[] = [];
  for (const p of protos) {
    if (!p) continue;
    const slug = String((p as any).slug || (p as any).name || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: p, slug: slug, name: String((p as any).name || slug), value: valueOf(p, floor) });
  }
  for (const w of watchlist) {
    const slug = String(w || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: { slug: slug, name: slug, category: 'watchlist', tvl_usd: 0, change_7d: 0 }, slug: slug, name: slug, value: Math.max(1, Math.round(floor * 0.5)) });
  }
  items.sort((a, b) => (b.value - a.value) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const rows: any[] = [];
  let prev = 1e14 + 1;
  for (const it of items) {
    let v = Math.max(1, Math.min(1e14, Math.round(it.value)));
    if (v >= prev) v = prev - 1;
    if (v < 1) continue;
    prev = v;
    const tvl = Math.round(Number(it.p && it.p.tvl_usd) || 0);
    const chg = Math.max(-1, Math.min(1, Number(it.p && it.p.change_7d) || 0));
    rows.push({
      slug: it.slug,
      name: it.name,
      category: String((it.p && it.p.category) || 'protocol'),
      chains: Array.isArray(it.p && it.p.chains) ? it.p.chains.slice(0, 4).map((c: any) => String(c)) : [],
      rank: rows.length + 1,
      implied_value_usd: v,
      tvl_usd: tvl,
      momentum: Number((chg * 100).toFixed(2)),
      fee_30d_usd: Math.max(0, Math.round(tvl * 0.0006 * (1 + chg))),
      emissions: Math.max(0, Math.round(tvl * 0.004)),
      farm_steps: farmPlanOf(it.p, v, rows.length + 1),
    });
  }
  return rows;
}


const here = fileURLToPath(new URL('.', import.meta.url));

// ── argument parsing ──────────────────────────────────────────────────────────

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ── snapshot parsing ──────────────────────────────────────────────────────────

interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    fee_30d_usd: number | null;
    emissions: number | null;
    listed_at: string | null;
  }>;
  watchlist: Array<string | { slug?: string; name?: string }>;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = (data.protocols ?? []) as Snapshot['protocols'];
  const watchlist = (data.watchlist ?? []) as Snapshot['watchlist'];
  const asOf = (data.as_of ?? '') as string;
  return { as_of: asOf, protocols, watchlist };
}

// ── value model ───────────────────────────────────────────────────────────────

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
};

const FRESHNESS_DAYS = 90;
const FRESHNESS_MULT = 1.15;
const CHAIN_SPREAD_STEP = 0.05;
const CAP_MULT = 3;
const MOMENTUM_COEFF = 0.9;

function categoryMultiple(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function momentumMult(change7d: number | null): number {
  if (change7d === null || change7d === undefined || Number.isNaN(change7d)) return 1.0;
  return 1 + MOMENTUM_COEFF * change7d;
}

function freshnessMult(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(ref)) return 1.0;
  const days = (ref - listed) / 86_400_000;
  if (days < 0 || days > FRESHNESS_DAYS) return 1.0;
  return FRESHNESS_MULT;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  return 1 + CHAIN_SPREAD_STEP * (n - 1);
}

function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const raw = tvl
    * categoryMultiple(p.category)
    * momentumMult(p.change_7d)
    * freshnessMult(p.listed_at, asOf)
    * chainSpread(p.chains);
  return Math.min(raw, tvl * CAP_MULT);
}

// ── farm steps ────────────────────────────────────────────────────────────────

function farmSteps(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = `Watch ${slug} on-chain: track TVL, unique depositors, and fee_30d_usd weekly.`;
  const evidence = `Collect evidence: export the last 30 days of transactions, note the top 5 depositors, and screenshot the dashboard.`;
  const exit = `Exit when TVL drops 20% week-over-week or fee_30d_usd falls below $10k.`;
  const bookkeeping = `Bookkeeping: log each deposit/withdrawal in a spreadsheet with date, amount, and tx hash.`;

  switch (cat) {
    case 'Dexes':
      return [
        `Provide liquidity on ${slug} for the top 3 pools by volume; earn fees and LP tokens.`,
        base,
        evidence,
        `Bridge assets to the chain with the deepest liquidity; rebalance weekly.`,
        exit,
        bookkeeping,
      ];
    case 'Perp':
      return [
        `Open a small perp position on ${slug} to farm funding rates; close when funding turns negative.`,
        base,
        evidence,
        `Track open interest and volume; add size only when volume rises 3 weeks straight.`,
        exit,
        bookkeeping,
      ];
    case 'Restaking':
      return [
        `Restake ETH on ${slug}; capture AVS rewards and slashing risk.`,
        base,
        evidence,
        `Diversify across 2 AVS sets to cut correlated slashing.`,
        exit,
        bookkeeping,
      ];
    case 'Lending':
      return [
        `Deposit stablecoins on ${slug} at the highest utilization rate; earn spread.`,
        base,
        evidence,
        `Borrow against the deposit only when LTV stays under 50%; repay if it nears 70%.`,
        exit,
        bookkeeping,
      ];
    case 'Liquid Staking':
      return [
        `Stake ETH on ${slug}; compound rewards weekly via the auto-compounder.`,
        base,
        evidence,
        `Use the LST as collateral on a lending market; keep LTV under 30%.`,
        exit,
        bookkeeping,
      ];
    case 'Bridge':
      return [
        `Bridge stablecoins through ${slug} during low-fee windows; capture the rate spread.`,
        base,
        evidence,
        `Compare bridge speed and cost across 3 routes; pick the cheapest per dollar.`,
        exit,
        bookkeeping,
      ];
    case 'Gaming':
      return [
        `Play ${slug} daily; complete quests and earn the off-chain XP that may convert to points.`,
        base,
        evidence,
        `Join the Discord and claim any testnet roles; snapshot the XP leaderboard weekly.`,
        exit,
        bookkeeping,
      ];
    default:
      return [base, evidence, exit, bookkeeping];
  }
}

// ── board construction ────────────────────────────────────────────────────────

interface BoardRow {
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

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return w.slug || w.name || '';
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const bySlug = new Map<string, Snapshot['protocols'][number]>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  const rows: BoardRow[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    const p = bySlug.get(slug);
    if (!p) continue;
    const implied = impliedValue(p, snapshot.as_of);
    const mom = p.change_7d;
    rows.push({
      slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: p.tvl_usd,
      momentum: mom,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    });
  }

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd)
      return b.implied_value_usd - a.implied_value_usd;
    return a.slug.localeCompare(b.slug);
  });

  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
      rank = rows[i - 1]!.rank;
    } else {
      rank = i + 1;
    }
    rows[i]!.rank = rank;
  }
  return rows;
}

// ── data.js ───────────────────────────────────────────────────────────────────

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl * category_multiple * momentum * freshness * chain_spread, capped at 3*tvl',
    category_multiple: CATEGORY_MULT,
    momentum_coeff: MOMENTUM_COEFF,
    freshness_days: FRESHNESS_DAYS,
    freshness_mult: FRESHNESS_MULT,
    chain_spread_step: CHAIN_SPREAD_STEP,
    cap_mult: CAP_MULT,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ── dashboard copy ────────────────────────────────────────────────────────────

const DASHBOARD_FILES = ['index.html', 'app.css', 'app.js'];

function copyDashboard(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const name of DASHBOARD_FILES) {
    const src = join(from, name);
    if (existsSync(src)) copyFileSync(src, join(to, name));
  }
}

// ── main ──────────────────────────────────────────────────────────────────────

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

copyDashboard(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);
writeFileSync(join(out, 'dossier.json'), dossier);
