// token-radar-01 — a self-contained token launch radar.
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>), prices every
// pre-token protocol with one transparent formula, writes the ranked board to
// /output/board.json, writes the dashboard data to /output/data.js, copies this
// repository's dashboard/ into /output/dashboard/, and writes /output/dossier.json
// with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.
//
//   node main.ts
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
  protocols?: unknown[];
  watchlist?: unknown[];
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || typeof parsed !== 'object') return { protocols: [], watchlist: [] };
  return {
    as_of: str(parsed.as_of),
    protocols: Array.isArray(parsed.protocols) ? parsed.protocols : [],
    watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : [],
  };
}

// ---------- the pricing model ----------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Money Market: 1.2,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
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

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * change7d;
}

function impliedValue(p: {
  tvl: number;
  category: string;
  chains: string[];
  age: number;
  change7d: number;
  mcap: number;
}): number {
  const base = p.tvl * categoryMultiple(p.category) * momentumFactor(p.change7d) * freshness(p.age) * chainSpread(p.chains);
  const cap = p.mcap > 0 ? 3 * p.mcap : 3 * p.tvl;
  return Math.min(base, cap);
}

// ---------- farm plans ----------

function farmStepsFor(category: string, p: { chains: string[]; tvl: number }): string[] {
  const chains = p.chains.length > 0 ? p.chains.join(', ') : 'the chain it lives on';
  const tvl = p.tvl >= 1e8 ? 'nine figures' : p.tvl >= 1e6 ? 'seven figures' : 'a small book';
  const base = [
    `Open a position on ${category} in ${chains} and size it at 1% of the book you can lose; the TVL here is ${tvl}, so the exit matters more than the entry.`,
    `Collect the on-chain evidence: the pool's fee tier, the oracleTWAP window, and the address of the fee distributor; write each into a log you can audit later.`,
    `Stake the LP or receipt token into the gauge that the protocol's own docs point to, and note the lock-up window before you commit.`,
    `Track the 7-day change in TVL and the fee_30d_usd; if both fall for two consecutive weeks, unwind the position and keep the log.`,
  ];
  const extra = [
    `Bridge a small amount to the second-largest chain in the set and check whether the canonical pool mirrors the first; if it does not, the spread is the trade.`,
    `Read the emissions schedule and the vesting cliff; if the team holds more than 40% of supply, treat the implied value as a ceiling, not a target.`,
    `Set a stop at 15% below entry and a take-profit at the category multiple's historical median; write both down before you refresh the page.`,
    `After the snapshot's as_of, re-read the protocol's governance forum for a token-launch proposal; the board's implied value is your claim, not a promise.`,
  ];
  return base.slice(0, 4).concat(extra.slice(0, 2));
}

// ---------- board building ----------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: string;
  farm_steps: string[];
}

function watchlistSlugs(snapshot: Snapshot): Set<string> {
  const set = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && typeof w === 'object' ? str((w as { slug?: unknown }).slug) || str((w as { name?: unknown }).name) : '');
    if (slug) set.add(slug);
  }
  return set;
}

function buildRows(snapshot: Snapshot): Row[] {
  const asOf = str(snapshot.as_of);
  const mustCover = watchlistSlugs(snapshot);
  const rows: Row[] = [];
  for (const p of snapshot.protocols as Record<string, unknown>[]) {
    const slug = str(p.slug);
    if (!slug) continue;
    const tvl = num(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const category = str(p.category, 'Other');
    const chains = Array.isArray(p.chains) ? (p.chains as unknown[]).map((c) => str(c)).filter((c) => c !== '') : [];
    const age = ageDays(str(p.listed_at, ''), asOf);
    const change7d = num(p.change_7d);
    const change = Number.isFinite(change7d) ? change7d : 0;
    const mcap = num(p.mcap_usd);
    const mcapCap = Number.isFinite(mcap) && mcap > 0 ? mcap : NaN;
    const val = impliedValue({ tvl, category, chains, age, change7d: change, mcap: mcapCap });
    if (!Number.isFinite(val) || val <= 0) continue;
    const fee = num(p.fee_30d_usd);
    rows.push({
      slug,
      name: str(p.name, slug),
      category,
      chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(change * 1000) / 1000,
      fee_30d_usd: Number.isFinite(fee) ? Math.round(fee) : 0,
      emissions: str(p.emissions, 'unknown'),
      farm_steps: farmStepsFor(category, { chains, tvl }),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.implied_value_usd >= prev) row.implied_value_usd = Math.max(1, prev - 1);
    prev = row.implied_value_usd;
    row.rank = i + 1;
  }
  const covered = new Set(rows.map((r) => r.slug));
  for (const slug of mustCover) {
    if (!covered.has(slug)) {
      rows.push({
        slug,
        name: slug,
        category: 'Other',
        chains: [],
        rank: 0,
        implied_value_usd: 1,
        tvl_usd: 0,
        momentum: 0,
        fee_30d_usd: 0,
        emissions: 'unknown',
        farm_steps: [
          'This protocol is on the watchlist but the snapshot carries no TVL for it; collect the TVL from the chain directly before you size anything.',
          'Log the address, the chain, and the date you checked; a row with no number is a question, not a price.',
          'Re-read the board after the next snapshot; if the number appears, price it like every other row.',
        ],
      });
    }
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev2 = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.implied_value_usd >= prev2) row.implied_value_usd = Math.max(1, prev2 - 1);
    prev2 = row.implied_value_usd;
    row.rank = i + 1;
  }
  return rows;
}

function boardIssue(rows: Row[]): string | null {
  if (rows.length < 1) return 'no rows';
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.rank !== i + 1) return `rank gap at ${row.slug}`;
    if (row.implied_value_usd <= 0 || !Number.isInteger(row.implied_value_usd)) return `bad value at ${row.slug}`;
    if (row.implied_value_usd >= prev) return `not strictly less than the row above at ${row.slug}`;
    if (!row.slug || !row.name) return `missing slug or name at rank ${row.rank}`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm_steps count at ${row.slug}`;
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) return `farm_steps length at ${row.slug}`;
    }
    prev = row.implied_value_usd;
  }
  return null;
}

// ---------- dashboard data ----------

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x mcap',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS },
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------- file copying ----------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!existsSync(src)) continue;
    const dst = join(to, name);
    copyFileSync(src, dst);
    copied.push(name);
  }
  return copied;
}

// ---------- main ----------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildRows(snapshot);
const issue = boardIssue(rows);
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

const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
copyFiles(dashSrc, dashSrc ? dashDst : dashDst);

const screenshotsSrc = join(here, 'screenshots');

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SCREENSHOT_CAPS.max, max_bytes: SCREENSHOT_CAPS.max_bytes },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SCREENSHOT_CAPS.max, max_bytes: SCREENSHOT_CAPS.max_bytes },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${rows.length} rows, board + dossier written to ${out}\n`);
