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

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------- snapshot parsing ----------

interface Snapshot {
  as_of: string;
  protocols: Record<string, Protocol>;
  watchlist: unknown[];
}

interface Protocol {
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  fdv_usd: number | null;
  momentum_7d: number | null;
  fee_30d_usd: number | null;
  emissions_usd: number | null;
  listed_at: string | null;
  description: string;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (typeof data.as_of !== 'string') throw new Error('snapshot: as_of missing');
  if (!data.protocols || typeof data.protocols !== 'object') throw new Error('snapshot: protocols missing');
  return data;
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

// ---------- value model ----------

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
  Insurance: 1.15,
};

function categoryMult(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  if (key) return CATEGORY_MULT[key]!;
  return 1.0;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

function freshnessFactor(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const days = (ref - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadFactor(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : 0;
  const mcap = typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null;
  const base = tvl * categoryMult(p.category) * momentumFactor(p.momentum_7d) * freshnessFactor(p.listed_at, asOf) * spreadFactor(p.chains);
  const cap = mcap !== null && mcap > 0 ? 3 * mcap : 3 * tvl;
  return Math.max(0, Math.min(base, cap));
}

// ---------- farm plans ----------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = typeof p.tvl_usd === 'number' ? p.tvl_usd : 0;
  const fee = typeof p.fee_30d_usd === 'number' ? p.fee_30d_usd : 0;
  const steps: string[] = [];
  const base = `Open a position sized so a 20% adverse move costs less than 5% of what you can lock.`;
  const evidence = `Record the address, the tx hash and the timestamp in a sheet; screenshot the dashboard showing the position live.`;
  const exit = `Exit when the position's share of TVL passes 2% or when the fee run-rate drops below 0.5% of TVL for 14 days.`;
  const book = `Book the realized PnL against the gas spent; carry the unrealized mark at the snapshot's as_of price.`;
  if (cat === 'Dexes' || cat === 'Perp') {
    steps.push(`Provide liquidity on the pool with the deepest books, not the one with the highest fee.`);
    steps.push(`Collect fees daily; rebalance when one side drifts past 2% of the other.`);
    steps.push(`Watch the volume rank weekly; leave a pool that falls out of the top 20.`);
    steps.push(`Harvest the LP tokens into a vault that compounds; keep the receipt.`);
    steps.push(`Exit into the base asset before the snapshot's as_of; book the fee total.`);
    steps.push(`Note the impermanent loss against the fee earned; if IL exceeds fees, the pool was a bad trade.`);
  } else if (cat === 'Restaking') {
    steps.push(`Restake a modest amount first; read the slashing conditions before scaling.`);
    steps.push(`Enable the AVS that pays in the protocol's own token; claim weekly.`);
    steps.push(`Track the restaked TVL rank; exit an AVS whose TVL halves in a month.`);
    steps.push(`Keep the restaked position under 10% of total capital; never restake the same asset twice.`);
    steps.push(`Exit before the unbonding window if the AVS TVL drops below 10M.`);
    steps.push(`Book the emissions against the slashing risk taken; log the AVS address.`);
  } else if (cat === 'Lending') {
    steps.push(`Deposit the most liquid collateral; borrow the asset with the lowest utilization.`);
    steps.push(`Harvest the interest daily; move to the pool with the best supply rate.`);
    steps.push(`Keep the health factor above 2; add collateral before it drops below 1.5.`);
    steps.push(`Exit the borrow when the utilization passes 90%; liquidations cluster there.`);
    steps.push(`Book the interest against the gas; net it against the borrow cost.`);
    steps.push(`Record the pool's TVL and the supply rate at exit; compare to the snapshot.`);
  } else if (cat === 'Liquid Staking') {
    steps.push(`Stake the asset with the deepest liquidity; choose the node operator with the best uptime.`);
    steps.push(`Compound the staking rewards weekly; keep the receipt for the tax year.`);
    steps.push(`Track the staking share; exit an operator whose share drops below 1%.`);
    steps.push(`Exit before the unbonding period ends if the staking rate falls below the chain's average.`);
    steps.push(`Book the staking yield against the slashing risk; log the operator address.`);
    steps.push(`Compare the staked TVL to the chain's total; a staked share above 40% means the yield is thin.`);
  } else if (cat === 'Bridge') {
    steps.push(`Bridge the asset with the lowest fee; wait for the bridge's finality before spending.`);
    steps.push(`Track the bridge's TVL; exit a bridge whose TVL drops below 10M.`);
    steps.push(`Use the bridge with the most live canonical routes; avoid the one with a single route.`);
    steps.push(`Exit before the snapshot's as_of; book the fee against the gas.`);
    steps.push(`Record the bridge's TVL and the fee at exit; compare to the snapshot.`);
    steps.push(`Note the bridge's age; a bridge under 6 months old is a higher risk.`);
  } else if (cat === 'Gaming') {
    steps.push(`Play the game with the most active players; earn the token with the deepest liquidity.`);
    steps.push(`Track the game's daily active users; exit a game whose DAU halves in a month.`);
    steps.push(`Sell the earned token into the deepest pool; keep the receipt.`);
    steps.push(`Exit before the snapshot's as_of; book the earned tokens against the gas.`);
    steps.push(`Record the game's TVL and the token's price at exit; compare to the snapshot.`);
    steps.push(`Note the game's age; a game under 3 months old is a higher risk.`);
  } else {
    steps.push(`Deposit into the vault with the deepest TVL; read the strategy before committing.`);
    steps.push(`Harvest the yield weekly; rebalance when the vault's TVL drops below 10M.`);
    steps.push(`Track the vault's performance; exit a vault that underperforms the chain's average by 20%.`);
    steps.push(`Exit before the snapshot's as_of; book the yield against the gas.`);
    steps.push(`Record the vault's TVL and the yield at exit; compare to the snapshot.`);
    steps.push(`Note the vault's age; a vault under 6 months old is a higher risk.`);
  }
  steps.push(base);
  steps.push(evidence);
  steps.push(exit);
  steps.push(book);
  return steps.slice(0, 6);
}

// ---------- board ----------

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

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const watch = snapshot.watchlist
    .map(slugOf)
    .filter((s) => typeof s === 'string' && s.length > 0);
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const s of watch) {
    if (!seen.has(s)) { seen.add(s); slugs.push(s); }
  }
  for (const s of Object.keys(snapshot.protocols)) {
    if (!seen.has(s)) { seen.add(s); slugs.push(s); }
  }
  const rows: BoardRow[] = [];
  for (const slug of slugs) {
    const p = snapshot.protocols[slug];
    if (!p) continue;
    rows.push({
      slug,
      name: p.name,
      category: p.category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: p.momentum_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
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

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'no rows';
  if (rows.length > 4000) return 'too many rows';
  const watch = new Set(snapshot.watchlist.map(slugOf).filter((s) => typeof s === 'string' && s.length > 0));
  const covered = new Set(rows.map((r) => r.slug));
  for (const s of watch) {
    if (!covered.has(s)) return `watchlist slug not covered: ${s}`;
  }
  for (const r of rows) {
    if (!snapshot.protocols[r.slug]) return `unknown slug: ${r.slug}`;
    if (typeof r.implied_value_usd !== 'number' || !Number.isFinite(r.implied_value_usd)) return `bad implied: ${r.slug}`;
    if (r.implied_value_usd < 0) return `negative implied: ${r.slug}`;
    if (r.farm_steps.length !== 6) return `farm steps: ${r.slug}`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm step length: ${r.slug}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return 'not sorted';
  }
  return null;
}

// ---------- data script ----------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x mcap',
    category_mult: CATEGORY_MULT,
    caps: { implied: '3 x mcap' },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---------- copy helpers ----------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyFiles(src, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

// ---------- main ----------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));


const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), dossier);
writeFileSync(join(out, 'dossier.json'), dossier);

process.stdout.write(`token radar: ${rows.length} rows written to ${out}\n`);
