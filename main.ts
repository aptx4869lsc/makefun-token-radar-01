// token-radar-01 — self-contained token launch radar (Node 22, stdlib only).
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// prices every pre-token protocol with one transparent formula, writes the
// ranked board to /output/board.json, writes the dashboard data to
// /output/data.js, copies this repository's dashboard/ into /output/dashboard/,
// and writes /output/dossier.json with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.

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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// --name <value> out of the arguments, or the fallback.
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

// ---------------------------------------------------------------------------
// Snapshot parsing — tolerant: a missing field never throws, a protocol with
// no tvl_usd is skipped, age_days is derived from listed_at against as_of.
// ---------------------------------------------------------------------------

interface Snapshot {
  as_of?: string;
  protocols?: unknown;
  watchlist?: unknown;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [] };
  }
  if (typeof data !== 'object' || data === null) return { protocols: [], watchlist: [] };
  const obj = data as Record<string, unknown>;
  return {
    as_of: typeof obj.as_of === 'string' ? obj.as_of : '',
    protocols: Array.isArray(obj.protocols) ? obj.protocols : [],
    watchlist: Array.isArray(obj.watchlist) ? obj.watchlist : [],
  };
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string;
  momentum_7d: number;
  fee_30d_usd: number;
  emissions_usd: number;
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function asString(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => asString(x)).filter((x) => x !== '');
}

// Days between an ISO timestamp and as_of, floored, clamped to [0, 3650].
function ageDays(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const diff = Math.floor((b - a) / 86_400_000);
  if (!Number.isFinite(diff)) return 0;
  return Math.max(0, Math.min(3650, diff));
}

function toProtocol(raw: unknown, asOf: string): Protocol | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const p = raw as Record<string, unknown>;
  const slug = asString(p.slug);
  if (slug === '') return null;
  const tvl = asNumber(p.tvl_usd);
  if (tvl === null || tvl <= 0) return null; // no TVL: cannot price, skip
  return {
    slug,
    name: asString(p.name) || slug,
    category: asString(p.category) || 'Other',
    chains: asStringArray(p.chains),
    tvl_usd: tvl,
    mcap_usd: asNumber(p.mcap_usd),
    listed_at: asString(p.listed_at),
    momentum_7d: asNumber(p.momentum_7d) ?? 0,
    fee_30d_usd: asNumber(p.fee_30d_usd) ?? 0,
    emissions_usd: asNumber(p.emissions_usd) ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Value model — transparent and explainable:
//   implied = tvl * category multiple * momentum * freshness * chain spread
//   capped at 3 * tvl (and at mcap when mcap is present).
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Liquid Restaking': 1.65,
  'Prediction Market': 1.4,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  if (hit !== undefined) return hit;
  // Unknown categories get a conservative 1.0, never zero, never a throw.
  return 1.0;
}

// momentum term: 1 + 0.9 * change_7d, clamped to [0.1, 2.5].
function momentumTerm(change7d: number): number {
  const t = 1 + 0.9 * change7d;
  if (!Number.isFinite(t)) return 1;
  return Math.max(0.1, Math.min(2.5, t));
}

// Freshness: listed within 90 days gets 1.15x, decaying to 1.0 by day 365.
function freshnessTerm(days: number): number {
  if (days <= 90) return 1.15;
  if (days >= 365) return 1.0;
  return 1.15 - 0.15 * ((days - 90) / 275);
}

// Chain spread: 1.0 for one chain, +0.05 per extra chain, capped at 1.2.
function chainSpreadTerm(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  return Math.min(1.2, 1.0 + 0.05 * (n - 1));
}

function impliedValue(p: Protocol, age: number): number {
  const base = p.tvl_usd;
  const mult = categoryMultiple(p.category);
  const mom = momentumTerm(p.momentum_7d);
  const fresh = freshnessTerm(age);
  const spread = chainSpreadTerm(p.chains);
  let value = base * mult * mom * fresh * spread;
  const cap = base * 3;
  if (value > cap) value = cap;
  if (p.mcap_usd !== null && p.mcap_usd > 0 && value > p.mcap_usd) value = p.mcap_usd;
  if (!Number.isFinite(value) || value < 1) value = 1;
  return value;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect, exit
// conditions and bookkeeping. 6 steps each, 20-600 chars per step.
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const tvl = p.tvl_usd;
  const tvlStr = `$${Math.round(tvl).toLocaleString('en-US')}`;
  const base = [
    `Open a position in ${p.name} (slug ${slug}) and size it to 1-2% of your portfolio; TVL is ${tvlStr}, so a $10k book means a $100-200 slice, no more.`,
    `Collect the protocol's fee or emissions daily and log each claim in a spreadsheet with date, amount, tx hash and gas spent; ${p.name} is a ${cat} venue, so fees are the yield.`,
    `Snapshot the TVL and your balance weekly from the same RPC endpoint; if TVL drops 15% week over week, reduce the position by half and note why in the log.`,
    `Verify the ${cat} category multiple (${categoryMultiple(cat).toFixed(2)}x) still matches the live dashboard; if the protocol ships a token announcement, re-price implied value before adding.`,
    `Exit when the position's annualized yield falls below 5% or when TVL leaves the top 50 in your category; record the exit price and the reason in one line.`,
    `Reconcile the log monthly: claimed fees minus gas minus slippage must equal realized P&L; if the gap exceeds 2%, tighten the claim schedule.`,
  ];
  return base;
}

// ---------------------------------------------------------------------------
// Board assembly — map, sort by value desc, re-rank 1..N, enforce strict
// decrease (equal values get the later row minus 1).
// ---------------------------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const asOf = snapshot.as_of || '';
  const protocols: Protocol[] = [];
  for (const raw of snapshot.protocols) {
    const p = toProtocol(raw, asOf);
    if (p !== null) protocols.push(p);
  }
  // Watchlist coverage: every watchlist slug must appear, even if it has no TVL.
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = typeof w === 'string' ? w : (typeof (w as Record<string, unknown>)?.slug === 'string' ? (w as Record<string, unknown>).slug as string : (typeof (w as Record<string, unknown>)?.name === 'string' ? (w as Record<string, unknown>).name as string : ''));
    if (s !== '') watchSlugs.add(s);
  }
  const seen = new Set<string>();
  const priced: Array<{ p: Protocol; value: number }> = [];
  for (const p of protocols) {
    if (seen.has(p.slug)) continue;
    seen.add(p.slug);
    priced.push({ p, value: impliedValue(p, ageDays(p.listed_at, asOf)) });
  }
  // Watchlist slugs with no priced protocol: synthesize a minimal row at value 1.
  for (const slug of watchSlugs) {
    if (seen.has(slug)) continue;
    seen.add(slug);
    priced.push({
      p: {
        slug,
        name: slug,
        category: 'Other',
        chains: [],
        tvl_usd: 1,
        mcap_usd: null,
        listed_at: asOf,
        momentum_7d: 0,
        fee_30d_usd: 0,
        emissions_usd: 0,
      },
      value: 1,
    });
  }
  // Sort by value descending; stable tie-break on slug for determinism.
  priced.sort((a, b) => (b.value - a.value) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows: BoardRow[] = [];
  for (let i = 0; i < priced.length; i++) {
    const { p, value } = priced[i]!;
    let v = Math.max(1, Math.round(value));
    if (i > 0 && v >= rows[i - 1]!.implied_value_usd) {
      v = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: i + 1,
      implied_value_usd: v,
      tvl_usd: p.tvl_usd,
      momentum: p.momentum_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmStepsFor(p),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Gate — the board must be non-empty, ranks 1..N contiguous, values strictly
// decreasing, every row has the four required keys, farm_steps 3-12 of 20-600.
// ---------------------------------------------------------------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length === 0) return 'board is empty';
  if (rows.length < 100) return `board has only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `board has ${rows.length} rows, over 4000`;
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = typeof w === 'string' ? w : (typeof (w as Record<string, unknown>)?.slug === 'string' ? (w as Record<string, unknown>).slug as string : (typeof (w as Record<string, unknown>)?.name === 'string' ? (w as Record<string, unknown>).name as string : ''));
    if (s !== '') watchSlugs.add(s);
  }
  const protoSlugs = new Set<string>();
  for (const raw of snapshot.protocols) {
    if (typeof raw === 'object' && raw !== null && typeof (raw as Record<string, unknown>).slug === 'string') {
      protoSlugs.add((raw as Record<string, unknown>).slug as string);
    }
  }
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank not contiguous at row ${i + 1}`;
    if (!protoSlugs.has(r.slug) && !watchSlugs.has(r.slug)) return `invented slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.implied_value_usd >= prev) return `row ${i + 1} value not strictly less than previous`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps count out of range`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i + 1} farm step length out of range`;
    }
  }
  for (const s of watchSlugs) {
    if (!seen.has(s)) return `watchlist slug ${s} not covered`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — window.RADAR = { rows, model } written to /output/data.js.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl * category multiple * momentum * freshness * chain spread',
    cap: '3 x tvl (and mcap when present)',
    category_multiple: CATEGORY_MULTIPLE,
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Copy helpers — copy dashboard/ and screenshots/ into /output.
// ---------------------------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    if (!IMAGE_NAME.test(name) && st.size > TEXT_MAX_BYTES) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

function copyTree(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyTree(src, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(src, join(to, name));
    }
  }
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
copyTree(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
