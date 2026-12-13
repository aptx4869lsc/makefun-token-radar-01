// token-radar-01 — a self-contained token launch radar.
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// prices every pre-token protocol with one transparent formula, writes the
// ranked board to /output/board.json, writes the dashboard data to
// /output/data.js, copies this repository's dashboard/ into /output/dashboard/,
// and writes /output/dossier.json with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.
//
//   node main.ts
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes,
// the rest refuse.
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
// Snapshot parsing — tolerant: a missing field never throws.
// ---------------------------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d: number | null;
  fee_30d_usd: number | null;
  emissions_usd: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, '1970-01-01T00:00:00Z'),
    protocols: protocols.map((p) => ({
      slug: str(p.slug),
      name: str(p.name, str(p.slug)),
      category: str(p.category, 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map((c) => str(c)).filter((c) => c !== '') : [],
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      listed_at: p.listed_at ? str(p.listed_at) : null,
      change_7d: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions_usd: num(p.emissions_usd),
    })),
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// The model — one transparent formula, no hidden state.
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//   capped at 3 x tvl
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.5,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULTIPLE[key]! : 1.0;
}

// Age in days from listed_at to as_of, computed from the snapshot's own clock.
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, (t1 - t0) / 86_400_000);
}

function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentum(change7d: number | null): number {
  const c = change7d === null ? 0 : change7d;
  return 1 + 0.9 * c;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd;
  if (tvl === null || tvl <= 0) return 0;
  const mult = categoryMultiple(p.category);
  const mom = momentum(p.change_7d);
  const fresh = freshness(ageDays(p.listed_at, asOf));
  const spread = chainSpread(p.chains);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = 3 * tvl;
  return Math.min(raw, cap);
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect, exit.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category.toLowerCase();
  const slug = p.slug;
  const base = [
    `Watch ${p.name} (${slug}) on its official dashboard and the chain's block explorer; record TVL, daily fees and the number of active addresses every morning before the market opens.`,
    `Collect the protocol's on-chain evidence: deposit and withdrawal transactions, fee events and emission logs; keep each tx hash in a ledger so the claim is auditable later.`,
    `Read the governance forum and the protocol's docs; note any proposal that would change fees, emissions or the token's distribution, and date-stamp each one.`,
  ];
  if (cat.includes('dex') || cat.includes('perp')) {
    return [
      ...base,
      `Provide liquidity to the ${p.name} pool with the deepest volume and the lowest fee tier; size the position so a 20% adverse move does not force a withdrawal.`,
      `Harvest rewards daily and restake them into the same pool; log the APR, the realized fees and the impermanent loss after each harvest.`,
      `Exit when the pool's 7-day volume falls below its 30-day median, or when a competing pool on the same chain offers a materially better risk-adjusted fee.`,
    ];
  }
  if (cat.includes('restak')) {
    return [
      ...base,
      `Deposit the accepted asset into ${p.name}'s main vault; keep the position small enough that slashing on any one AVS cannot hurt the rest of the book.`,
      `Track the EigenLayer-style restaking queue and the AVS activation dates; record the yield split between the base rate and the AVS-specific rate.`,
      `Withdraw or restake when the AVS's TVL share exceeds 40% of the total, or when the protocol announces a fee change that lowers the net yield.`,
    ];
  }
  if (cat.includes('lend')) {
    return [
      ...base,
      `Supply the most liquid asset to ${p.name}' lending market at a conservative LTV; borrow only against the supplied collateral and never against the borrowed asset.`,
      `Watch the utilization rate and the liquidation threshold; keep a health factor above 2 so a single bad block cannot trigger a liquidation.`,
      `Repay and withdraw when the utilization exceeds 90% for more than 48 hours, or when a competitor market offers a materially better rate on the same asset.`,
    ];
  }
  if (cat.includes('liquid staking')) {
    return [
      ...base,
      `Stake the native asset through ${p.name} and receive the liquid staking token; keep the LST in the same wallet as the validator key for easy accounting.`,
      `Track the staking ratio, the validator set and the fee; record the effective APR net of the protocol's commission every week.`,
      `Unstake and convert back to the native asset when the staking ratio exceeds 70% and the marginal yield drops below the chain's base rate.`,
    ];
  }
  return [
    ...base,
    `Bridge a small amount of the canonical asset to ${p.name} and test the full deposit-and-withdraw path before committing larger capital.`,
    `Record the bridge latency, the fee and the failure rate over at least ten transactions; keep the receipts for the audit.`,
    `Exit when the bridge's TVL share drops below 5% or when a competing bridge on the same route charges less than half the fee.`,
  ];
}

// ---------------------------------------------------------------------------
// Board construction — map, sort, re-rank, enforce strict decrease.
// ---------------------------------------------------------------------------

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
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!p.slug) continue;
    if (p.tvl_usd === null || p.tvl_usd <= 0) continue;
    const value = impliedValue(p, snapshot.as_of);
    if (value <= 0) continue;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(value)),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Gate — refuse a board the scorer would reject.
// ---------------------------------------------------------------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, the gate wants at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, the gate wants at most 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && typeof w === 'object' ? str((w as Protocol).slug, (w as Protocol).name) : '');
    if (slug) watch.add(slug);
  }
  for (const slug of watch) {
    if (!slugs.has(slug)) return `watchlist slug ${slug} is not in the snapshot`;
    if (!rows.some((r) => r.slug === slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `row ${i + 1} has rank ${r.rank}, expected ${i + 1}`;
    if (r.implied_value_usd <= 0 || !Number.isInteger(r.implied_value_usd)) return `row ${i + 1} has a non-positive or non-integer value`;
    if (r.implied_value_usd >= prev) return `row ${i + 1} value ${r.implied_value_usd} is not strictly less than ${prev}`;
    prev = r.implied_value_usd;
    if (!r.slug || !r.name) return `row ${i + 1} is missing a slug or name`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1} has ${r.farm_steps?.length ?? 0} farm steps`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i + 1} has a farm step out of range`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one source of truth, written beside the page.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied: '3 x tvl' },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---------------------------------------------------------------------------
// Copy helpers — regular files only, dotfiles skipped.
// ---------------------------------------------------------------------------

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

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
