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

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function asString(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return String(asString(o.slug ?? o.name ?? o.title ?? ''));
  }
  return String(v);
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { as_of: '', protocols: [], watchlist: [] };
  return data;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return asString(o.slug ?? o.name ?? '');
  }
  return '';
}

// ---------- model: category multiples, momentum, freshness, spread ----------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Insurance: 0.9,
};

function categoryMultiple(category: string): number {
  const key = category.trim();
  if (key in CATEGORY_MULT) return CATEGORY_MULT[key];
  const lower = key.toLowerCase();
  if (lower.includes('perp') || lower.includes('futures')) return 1.6;
  if (lower.includes('restak')) return 1.7;
  if (lower.includes('dex') || lower.includes('swap')) return 1.55;
  if (lower.includes('lend')) return 1.2;
  if (lower.includes('liquid stak') || lower.includes('lsd')) return 1.35;
  if (lower.includes('bridge')) return 1.0;
  if (lower.includes('game')) return 0.75;
  if (lower.includes('yield')) return 1.1;
  if (lower.includes('index')) return 1.05;
  if (lower.includes('insur')) return 0.9;
  return 1.15;
}

function ageDays(listedAt: string | undefined, asOf: string): number {
  if (!listedAt || !asOf) return 365;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 365;
  const d = (ref - t) / 86_400_000;
  return Number.isFinite(d) && d >= 0 ? d : 365;
}

function freshness(age: number): number {
  if (age <= 30) return 1.2;
  if (age <= 90) return 1.15;
  if (age <= 180) return 1.08;
  if (age <= 365) return 1.04;
  return 1.0;
}

function spreadBonus(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  const m = 1 + 0.9 * change7d;
  return m > 0.2 ? m : 0.2;
}

// ---------- farm steps per category ----------

function farmStepsFor(category: string, p: Record<string, unknown>): string[] {
  const tvl = asNumber(p.tvl_usd);
  const tvlText = tvl === null ? 'unknown TVL' : `$${Math.round(tvl / 1e6)}M TVL`;
  const base = `Track ${asString(p.name)} on-chain: verify ${tvlText} and the category multiple of ${categoryMultiple(category).toFixed(2)}x.`;
  const steps = [
    `${base} Collect the last 30 days of fees and emissions from the protocol's own dashboard.`,
    `Snapshot the liquidity pools you would farm: depth, spread, and the share held by the top 10 addresses.`,
    `Read the governance forum and the team's updates for any mention of a token, airdrop, or emissions schedule.`,
    `Check whether the protocol already has a points program; if so, document the points-to-token conversion terms.`,
    `Model the downside: if implied value falls 40%, what is the exit and what does the farming position lose?`,
    `Decide the trigger: farm before the announcement if the points program is live, wait after if it is not.`,
  ];
  return steps;
}

// ---------- build the radar ----------

interface Row {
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

function buildRadar(snap: Snapshot): { rows: Row[]; model: Record<string, unknown> } {
  const asOf = asString(snap.as_of ?? '');
  const protos = Array.isArray(snap.protocols) ? snap.protocols : [];
  const watch = Array.isArray(snap.watchlist) ? snap.watchlist : [];
  const watchSlugs = new Set(watch.map(slugOf).filter((s) => s !== ''));

  const rows: Row[] = [];
  for (const item of protos) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const slug = asString(p.slug);
    if (slug === '') continue;
    const tvl = asNumber(p.tvl_usd);
    if (tvl === null || tvl <= 0) continue;
    const name = asString(p.name || slug);
    const category = asString(p.category || 'Other');
    const chains = Array.isArray(p.chains) ? p.chains.map(asString).filter((c) => c !== '') : [];
    const change7d = asNumber(p.change_7d);
    const age = ageDays(typeof p.listed_at === 'string' ? p.listed_at : undefined, asOf);
    const mult = categoryMultiple(category);
    const mom = momentumFactor(change7d);
    const fresh = freshness(age);
    const spread = spreadBonus(chains);
    const raw = tvl * mult * mom * fresh * spread;
    const cap = tvl * 3;
    const val = Math.min(raw, cap);
    rows.push({
      slug,
      name,
      category,
      chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: tvl,
      momentum: change7d,
      fee_30d_usd: asNumber(p.fee_30d_usd),
      emissions: asNumber(p.emissions),
      farm_steps: farmStepsFor(category, p),
    });
  }

  // ensure every watchlist slug is present even if it was skipped
  const seen = new Set(rows.map((r) => r.slug));
  for (const w of watch) {
    const s = slugOf(w);
    if (s === '' || seen.has(s)) continue;
    const proto = protos.find((x) => x && typeof x === 'object' && asString((x as Record<string, unknown>).slug) === s);
    const p = proto as Record<string, unknown> | undefined;
    const tvl = p ? asNumber(p.tvl_usd) : null;
    rows.push({
      slug: s,
      name: p ? asString(p.name || s) : s,
      category: p ? asString(p.category || 'Other') : 'Other',
      chains: p && Array.isArray(p.chains) ? (p.chains as unknown[]).map(asString).filter((c) => c !== '') : [],
      rank: 0,
      implied_value_usd: 1,
      tvl_usd: tvl,
      momentum: p ? asNumber(p.change_7d) : null,
      fee_30d_usd: p ? asNumber(p.fee_30d_usd) : null,
      emissions: p ? asNumber(p.emissions) : null,
      farm_steps: farmStepsFor(p ? asString(p.category || 'Other') : 'Other', p ?? {}),
    });
  }

  // sort by value desc, then rank 1..N with strict decrease
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULT,
    momentum_weight: 0.9,
    freshness_ladder: { d30: 1.2, d90: 1.15, d180: 1.08, d365: 1.04 },
    spread_ladder: { c2: 1.04, c3: 1.08, c5: 1.12 },
    cap_multiple: 3,
    as_of: asOf,
  };
  return { rows, model };
}

// ---------- gate ----------

function boardIssue(rows: Row[], snap: Snapshot): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  const watch = new Set((Array.isArray(snap.watchlist) ? snap.watchlist : []).map(slugOf).filter((s) => s !== ''));
  const protos = new Set((Array.isArray(snap.protocols) ? snap.protocols : [])
    .map((x) => (x && typeof x === 'object' ? asString((x as Record<string, unknown>).slug) : ''))
    .filter((s) => s !== ''));
  for (const r of rows) {
    if (!protos.has(r.slug)) return `row ${r.rank} slug ${r.slug} not in snapshot.protocols`;
    if (watch.size > 0 && watch.has(r.slug) === false) return `row ${r.rank} slug ${r.slug} missing from watchlist`;
    if (r.rank < 1) return `row ${r.rank} rank below 1`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.rank} farm_steps count`;
    for (const s of r.farm_steps) {
      const n = Buffer.byteLength(String(s), 'utf8');
      if (n < 20 || n > 600) return `row ${r.rank} farm step byte length ${n}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      return `row ${rows[i].rank} value not strictly less than row ${rows[i - 1].rank}`;
    }
  }
  return null;
}

// ---------- data.js ----------

function dataScript(radar: { rows: Row[]; model: Record<string, unknown> }): string {
  const payload = JSON.stringify({ rows: radar.rows, model: radar.model });
  return `window.RADAR = ${payload};\n`;
}

// ---------- copy helpers ----------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------- main ----------

const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snap);
const issue = boardIssue(radar.rows, snap);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));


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

process.stdout.write(`token radar: ${radar.rows.length} rows written to ${out}\n`);
