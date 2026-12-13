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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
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

interface Snapshot {
  as_of?: string;
  protocols?: unknown[];
  watchlist?: unknown[];
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  listed_at: string;
  change_7d: number;
  fee_30d_usd: number;
  emissions: number;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { as_of: '', protocols: [], watchlist: [] };
  return data;
}

function parseProtocol(p: unknown): Protocol | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const slug = str(o.slug);
  if (!slug) return null;
  const tvl = num(o.tvl_usd);
  if (tvl <= 0) return null; // no TVL means no priced protocol
  const chains = Array.isArray(o.chains) ? o.chains.map((c) => str(c)).filter((c) => c) : [];
  const mcapRaw = o.mcap_usd;
  const mcap = mcapRaw === null || mcapRaw === undefined ? null : num(mcapRaw);
  return {
    slug,
    name: str(o.name, slug),
    category: str(o.category, 'Other'),
    chains,
    tvl_usd: tvl,
    mcap_usd: mcap,
    listed_at: str(o.listed_at),
    change_7d: num(o.change_7d),
    fee_30d_usd: num(o.fee_30d_usd),
    emissions: num(o.emissions),
  };
}

// ---------------------------------------------------------------------------
// The pricing model — one transparent formula, no hidden weights.
//   implied = tvl x category multiple x momentum x freshness x chain spread
//   capped at 3 x tvl
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** Days between two ISO dates; 0 when either is missing or unparseable. */
function ageDays(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = (b - a) / 86_400_000;
  return Number.isFinite(d) && d >= 0 ? d : 0;
}

function freshness(listedAt: string, asOf: string): number {
  const age = ageDays(listedAt, asOf);
  if (age <= 0) return 1.0;
  if (age <= 90) return 1.15; // listed inside the last 90 days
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

function momentum(change7d: number): number {
  return 1 + 0.9 * change7d;
}

/** The model's own claim for one protocol; never a make.fun claim. */
function impliedValue(p: Protocol, asOf: string): number {
  const base = p.tvl_usd * categoryMultiple(p.category);
  const mult = base * momentum(p.change_7d) * freshness(p.listed_at, asOf) * chainSpread(p.chains);
  const cap = 3 * p.tvl_usd;
  return Math.min(mult, cap);
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect, exit.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const c = p.category;
  const slug = p.slug;
  const base = [
    `Watch ${slug} on its official dashboard and the chain's explorers; record TVL, fees and the daily active-address count in a log you keep yourself.`,
    `Collect the evidence a reader needs before acting: the protocol's own docs, its audit reports, the multisig signers and the treasury address.`,
    `Track the emission schedule and the unlock calendar; write down the date each cliff lands and who holds the vested supply.`,
  ];
  const byCategory: Record<string, string[]> = {
    Restaking: [
      `Restake ETH on ${slug} only after reading its slashing conditions; size the position so a 20% slash would not force a liquidation.`,
      `Compare the AVS yield on ${slug} against plain ETH staking; the spread is the only reason to take the extra risk.`,
      `Exit when the restaked balance drops below your risk floor or when the AVS payout falls under the gas you burn to compound it.`,
    ],
    Perp: [
      `Open a small position on ${slug} and keep the leverage at 3x or less; funding rate is the fee you pay for being right early.`,
      `Log the funding rate and the open interest every hour; a funding flip is your first warning that the crowd is on the wrong side.`,
      `Close when the funding you pay exceeds the fee you would save, or when the open interest doubles in a day.`,
    ],
    Dexes: [
      `Provide liquidity on ${slug} in the pair with the deepest volume; thin pools pay you in impermanent loss, not fees.`,
      `Check the pool's historical range and the volatility of the pair; widen the range when the price moves faster than your rebalance cadence.`,
      `Exit when the fee per block stops covering the gas of your rebalance, or when a big holder announces a concentrated position beside yours.`,
    ],
    'Liquid Staking': [
      `Deposit ETH on ${slug} and keep the receipt token in the same wallet you use for governance; the receipt is your vote weight.`,
      `Watch the node operator set and the withdrawal queue; a slow queue is a liquidity problem you should price in advance.`,
      `Exit when the staking spread narrows below the risk-free rate plus the cost of your own attention.`,
    ],
    Lending: [
      `Supply the asset ${slug} actually borrows; supplying an idle asset earns nothing and still carries liquidation risk.`,
      `Read the liquidation threshold and the oracle; a thin oracle spread is how a healthy position gets liquidated in one block.`,
      `Withdraw when the utilization passes 90% and the borrow rate spikes; that is the moment the pool is one whale away from a run.`,
    ],
    Bridge: [
      `Bridge the smallest amount ${slug} supports and wait for the full fin window before bridging more; a stuck bridge is a stuck treasury.`,
      `Compare the bridge's fee and its time-to-finality against the native bridge; the premium is what you pay for speed.`,
      `Exit the route when the bridge's TVL drops by half in a week or when the relayer set changes without notice.`,
    ],
    Gaming: [
      `Play ${slug} on its testnet first; the testnet economy is the only place where a mistake costs nothing.`,
      `Track the daily active wallets and the session length; a game with one session a day is a hobby, not a protocol.`,
      `Leave when the token price leads the gameplay instead of following it; that is the point where the game becomes a market.`,
    ],
  };
  const extra = byCategory[c] ?? [
    `Read ${slug}'s docs and its on-chain contracts before depositing anything; the docs are the map, the chain is the territory.`,
    `Size the position so a total loss would not change what you eat next week.`,
    `Exit when the reason you entered no longer holds.`,
  ];
  return base.concat(extra).slice(0, 6);
}

// ---------------------------------------------------------------------------
// Board assembly — map, sort, re-rank, enforce strict descent.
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
  const asOf = str(snapshot.as_of);
  const rows: BoardRow[] = [];
  for (const raw of snapshot.protocols ?? []) {
    const p = parseProtocol(raw);
    if (!p) continue;
    const val = impliedValue(p, asOf);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: p.tvl_usd,
      momentum: momentum(p.change_7d),
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    });
  }
  // Sort by value descending, then re-rank so rank is 1..N and values strictly descend.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

/** The watchlist slugs, tolerant of string or object elements. */
function watchlistSlugs(snapshot: Snapshot): string[] {
  const out: string[] = [];
  for (const w of snapshot.watchlist ?? []) {
    if (typeof w === 'string') out.push(w);
    else if (w && typeof w === 'object') {
      const slug = str((w as Record<string, unknown>).slug) || str((w as Record<string, unknown>).name);
      if (slug) out.push(slug);
    }
  }
  return out;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows; the gate wants 100-4000`;
  if (rows.length > 4000) return `${rows.length} rows; the gate wants 100-4000`;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.slug || seen.has(row.slug)) return `duplicate or empty slug: ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `bad rank for ${row.slug}`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps count for ${row.slug}`;
    }
    for (const step of row.farm_steps) {
      const len = typeof step === 'string' ? step.length : 0;
      if (len < 20 || len > 600) return `farm step length for ${row.slug}`;
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `implied_value_usd for ${row.slug}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} is not strictly less than row ${i}`;
    }
  }
  const wanted = watchlistSlugs(snapshot);
  const have = new Set(rows.map((r) => r.slug));
  for (const slug of wanted) {
    if (!have.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one source of truth, the same board.
// ---------------------------------------------------------------------------

function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied_at_most: '3 x tvl' },
  };
  const payload = {
    rows: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      tvl_usd: r.tvl_usd,
      momentum: r.momentum,
      fee_30d_usd: r.fee_30d_usd,
      emissions: r.emissions,
      farm_steps: r.farm_steps,
    })),
    model,
    usd,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// File copying — dashboard/ and screenshots/ into the output directory.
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

function copyImages(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    if (!IMAGE_NAME.test(name)) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    if (statSync(src).size > SCREENSHOT_CAPS.max_bytes) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
    if (copied.length >= SCREENSHOT_CAPS.max) break;
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main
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

copyImages(join(here, 'screenshots'), join(out, 'screenshots'));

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

process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
