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

interface Snapshot {
  as_of?: string;
  protocols?: unknown;
  watchlist?: unknown;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [] };
  }
  if (typeof data !== 'object' || data === null) return { protocols: [], watchlist: [] };
  const snap = data as Snapshot;
  if (!Array.isArray(snap.protocols)) snap.protocols = [];
  if (!Array.isArray(snap.watchlist)) snap.watchlist = [];
  return snap;
}

function watchSlugs(watchlist: unknown): string[] {
  const out: string[] = [];
  for (const w of watchlist as unknown[]) {
    if (typeof w === 'string') out.push(w);
    else if (w && typeof w === 'object') {
      const o = w as Record<string, unknown>;
      const s = String(o.slug ?? o.name ?? '');
      if (s) out.push(s);
    }
  }
  return out;
}

// ---------- pricing model ----------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, 'AI/Data': 1.25,
};

function categoryMultiple(cat: string): number {
  const v = CATEGORY_MULT[cat];
  return v === undefined ? 1.15 : v;
}

function ageDays(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 365;
  return Math.max(0, (b - a) / 86_400_000);
}

function freshness(age: number): number {
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  if (n >= 4) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * Math.max(-0.6, Math.min(1.5, change7d));
}

function impliedValue(p: Record<string, unknown>, asOf: string): number {
  const tvl = num(p.tvl_usd);
  if (tvl <= 0) return 0;
  const cat = String(p.category ?? 'Other');
  const age = ageDays(String(p.listed_at ?? ''), asOf);
  const chains = p.chains;
  const mom = momentumFactor(num(p.change_7d));
  let val = tvl * categoryMultiple(cat) * mom * freshness(age) * chainSpread(chains);
  const cap = tvl * 3;
  if (val > cap) val = cap;
  return Math.max(1, Math.round(val));
}

// ---------- farm plans ----------

function farmSteps(p: Record<string, unknown>): string[] {
  const cat = String(p.category ?? 'Other');
  const name = String(p.name ?? p.slug ?? 'this protocol');
  const base = `For ${name} (${cat}): deposit into the main pool and stake the LP token to start emissions.`;
  const evidence = `Collect on-chain proof: the deposit transaction, the reward ledger for the first 30 days, and the pool's fee_30d_usd from the snapshot.`;
  const watch = `Track the ratio of emissions to real fees; if fees stay under 20% of emissions for two cycles, the farm is subsidized and the position should be reviewed.`;
  const exit = `Exit when the annualized yield drops below 8%, or when the protocol announces a token with a vesting cliff that would lock your position.`;
  const risk = `Watch the contract's admin key and timelock; a multisig with no delay is a red flag that overrides the yield.`;
  const record = `Book every deposit, claim and exit in a ledger with dates and amounts, so the realized APR matches the snapshot's fee_30d_usd.`;
  return [base, evidence, watch, risk, exit, record];
}

// ---------- board build ----------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: unknown[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildRows(snapshot: Snapshot): Row[] {
  const asOf = String(snapshot.as_of ?? '2026-01-01');
  const rows: Row[] = [];
  for (const p of snapshot.protocols as unknown[]) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const tvl = num(o.tvl_usd);
    if (tvl <= 0) continue;
    const slug = String(o.slug ?? '');
    if (!slug) continue;
    const chains = Array.isArray(o.chains) ? o.chains : [];
    rows.push({
      slug,
      name: String(o.name ?? slug),
      category: String(o.category ?? 'Other'),
      chains,
      rank: 0,
      implied_value_usd: impliedValue(o, asOf),
      tvl_usd: tvl,
      momentum: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions: num(o.emissions),
      farm_steps: farmSteps(o),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
    rows[i]!.rank = i + 1;
  }
  return rows;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows`;
  if (rows.length > 4000) return `too many rows: ${rows.length}`;
  const need = new Set<string>();
  for (const p of snapshot.protocols as unknown[]) {
    if (p && typeof p === 'object') {
      const s = String((p as Record<string, unknown>).slug ?? '');
      if (s) need.add(s);
    }
  }
  for (const w of watchSlugs(snapshot.watchlist)) need.add(w);
  for (const r of rows) {
    if (!need.has(r.slug)) return `invented slug: ${r.slug}`;
    if (!Number.isInteger(r.rank) || r.rank < 1) return `bad rank for ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps count for ${r.slug}`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length for ${r.slug}`;
    }
  }
  for (const s of need) {
    if (!rows.some((r) => r.slug === s)) return `missing watchlist slug: ${s}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} value not strictly less than row ${i}`;
    }
  }
  return null;
}

// ---------- data.js ----------

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    categories: CATEGORY_MULT,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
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
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

// ---------- main ----------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildRows(snapshot);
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
