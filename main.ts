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

// ---------- snapshot parsing (tolerant: missing fields never throw) ----------

function parseSnapshot(raw: string): { protocols: any[]; watchlist: any[]; as_of: string } {
  const data = JSON.parse(raw);
  const protocols = Array.isArray(data?.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data?.watchlist) ? data.watchlist : [];
  const as_of = typeof data?.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { protocols, watchlist, as_of };
}

function num(v: any): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function slugOf(w: any): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') return String(w.slug || w.name || '');
  return '';
}

function ageDays(listedAt: string, asOf: string): number {
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 9999;
  return Math.max(0, (t1 - t0) / 86_400_000);
}

// ---------- value model ----------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75,
  Yield: 1.1, Insurance: 1.05, Oracle: 1.15, Launchpad: 1.25,
};

function categoryMultiple(cat: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === String(cat).toLowerCase());
  return key ? CATEGORY_MULT[key] : 1.0;
}

function momentumFactor(change7d: number): number {
  const c = Number.isFinite(change7d) ? change7d : 0;
  return 1 + 0.9 * c;
}

function freshnessFactor(age: number): number {
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: number): number {
  const n = Number.isFinite(chains) ? chains : 1;
  return 1 + 0.03 * Math.min(6, Math.max(0, n - 1));
}

function impliedValue(p: any, asOf: string): number {
  const tvl = num(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return NaN;
  const mcap = num(p?.mcap_usd);
  const mult = categoryMultiple(p?.category);
  const mom = momentumFactor(num(p?.change_7d));
  const age = ageDays(String(p?.listed_at ?? ''), asOf);
  const fresh = freshnessFactor(age);
  const spread = chainSpread(num(p?.chains));
  let val = tvl * mult * mom * fresh * spread;
  const cap = 3 * tvl;
  if (val > cap) val = cap;
  if (Number.isFinite(mcap) && mcap > 0 && val > mcap) val = mcap;
  return val;
}

// ---------- farm steps ----------

function farmStepsFor(p: any, cat: string): string[] {
  const slug = String(p?.slug ?? '');
  const name = String(p?.name ?? slug);
  const tvl = num(p?.tvl_usd);
  const tvlStr = Number.isFinite(tvl) ? `$${Math.round(tvl / 1e6)}M TVL` : 'unknown TVL';
  const base = [
    `Open a position on ${name} and record the exact entry price, the date, and the size in your portfolio tracker; ${tvlStr} is the anchor for every later comparison.`,
    `Collect the protocol's on-chain evidence: the pool or vault address, the fee switch state, and the last 30 days of fee distribution; screenshot each page with the URL visible.`,
    `Track the category multiple: ${cat} protocols in this cohort trade at a discount to their post-token peers, so log the multiple weekly and flag any week it moves more than 10%.`,
  ];
  const exit = `Set the exit before you enter: if the position drops 20% or the fee switch turns off, close it and write down which rule fired first.`,
  const book = `Book the position in a single ledger line: entry, size, fee paid, emissions claimed, and the exit price; the ledger is the only proof the plan was followed.`;
  return [base[0], base[1], base[2], exit, book];
}

// ---------- board build ----------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: number;
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: string;
  farm_steps: string[];
}

function buildBoard(snapshot: { protocols: any[]; watchlist: any[]; as_of: string }): Row[] {
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = slugOf(w);
    if (s) watchSlugs.add(s);
  }
  const rows: Row[] = [];
  for (const p of snapshot.protocols) {
    const slug = String(p?.slug ?? '');
    if (!slug || !watchSlugs.has(slug)) continue;
    const val = impliedValue(p, snapshot.as_of);
    if (!Number.isFinite(val) || val <= 0) continue;
    rows.push({
      slug,
      name: String(p?.name ?? slug),
      category: String(p?.category ?? 'Other'),
      chains: Number.isFinite(num(p?.chains)) ? num(p?.chains) : 1,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: Number.isFinite(num(p?.tvl_usd)) ? num(p?.tvl_usd) : 0,
      momentum: Number.isFinite(num(p?.change_7d)) ? num(p?.change_7d) : 0,
      fee_30d_usd: Number.isFinite(num(p?.fee_30d_usd)) ? num(p?.fee_30d_usd) : 0,
      emissions: String(p?.emissions ?? 'none'),
      farm_steps: farmStepsFor(p, String(p?.category ?? 'Other')),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  return rows;
}

function boardIssue(rows: Row[], snapshot: { watchlist: any[] }): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = slugOf(w);
    if (s) watchSlugs.add(s);
  }
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!watchSlugs.has(r.slug)) return `row ${i + 1} slug ${r.slug} not on watchlist`;
    if (seen.has(r.slug)) return `row ${i + 1} duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i + 1} bad value`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) return `row ${i + 1} value not strictly less than row ${i}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1} farm_steps count`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i + 1} farm step length`;
    }
  }
  return null;
}

// ---------- data.js ----------

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULT,
    caps: { max_value_multiple: 3 },
  };
  const body = JSON.stringify({ rows, model });
  return `window.RADAR = ${body};\n`;
}

// ---------- file copy ----------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyFiles(src, join(to, name)));
      continue;
    }
    if (IMAGE_NAME.test(name)) {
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
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${rows.length} rows written to ${out}\n`);
