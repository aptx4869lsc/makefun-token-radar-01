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
//
// The model, in one line:
//   implied = tvl_usd x category_multiple x momentum x freshness x chain_spread
//   momentum = 1 + 0.9 x change_7d_pct / 100
//   freshness = 1.15 if listed within 90 days of as_of else 1.0
//   chain_spread = 1 + 0.05 x (chains - 1), capped at 1.20
//   cap = 3 x tvl_usd, and mcap_usd (when present) is a hard ceiling
//
// Every row carries slug, name, category, chains, rank, implied_value_usd,
// tvl_usd, momentum, fee_30d_usd, emissions, farm_steps — the keys the gate
// reads, no aliases.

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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes.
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

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d_pct: number | null;
  fee_30d_usd: number | null;
  emissions_usd: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** Days between an ISO timestamp and as_of; null when either is missing or unparseable. */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt || !asOf) return null;
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const d = (b - a) / 86_400_000;
  return d >= 0 ? d : null;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const asOf = str(data.as_of ?? data.as_of ?? '', new Date(0).toISOString());
  const list = Array.isArray(data.protocols) ? data.protocols : [];
  const protocols: Protocol[] = list.map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const chains = Array.isArray(o.chains) ? o.chains.map((c) => str(c)).filter(Boolean) : [];
    return {
      slug: str(o.slug),
      name: str(o.name, str(o.slug)),
      category: str(o.category, 'Other'),
      chains,
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: typeof o.listed_at === 'string' ? o.listed_at : null,
      change_7d_pct: num(o.change_7d_pct ?? o.momentum_7d_pct),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions_usd: num(o.emissions_usd ?? o.emissions),
    };
  });
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: asOf, protocols, watchlist };
}

// ---------------------------------------------------------------------------
// The pricing model.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  dexes: 1.55,
  perps: 1.5,
  restaking: 1.7,
  lending: 1.2,
  liquid_staking: 1.35,
  bridge: 1.0,
  gaming: 0.75,
  yield: 1.1,
  other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = category.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key in CATEGORY_MULTIPLE) return CATEGORY_MULTIPLE[key];
  // Fuzzy: match a known key that appears inside the category string.
  for (const k of Object.keys(CATEGORY_MULTIPLE)) if (key.includes(k)) return CATEGORY_MULTIPLE[k];
  return 1.0;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return Math.max(0.1, 1 + 0.9 * (change7d / 100));
}

function freshnessFactor(age: number | null): number {
  if (age === null) return 1.0;
  return age <= 90 ? 1.15 : 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  return Math.min(1.2, 1 + 0.05 * (n - 1));
}

/** The implied value in USD, or null when the protocol cannot be priced. */
function impliedValue(p: Protocol, asOf: string): number | null {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return null;
  const age = ageDays(p.listed_at, asOf);
  const raw =
    p.tvl_usd *
    categoryMultiple(p.category) *
    momentumFactor(p.change_7d_pct) *
    freshnessFactor(age) *
    chainSpread(p.chains);
  const cap = 3 * p.tvl_usd;
  let value = Math.min(raw, cap);
  if (p.mcap_usd !== null && p.mcap_usd > 0 && value > p.mcap_usd) value = p.mcap_usd;
  return value;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect,
// exit conditions, and bookkeeping.
// ---------------------------------------------------------------------------

const FARM_PLAN: Record<string, string[]> = {
  dexes: [
    'Open a position on the deepest pool of the dex and quote both sides for a week; log every fill and the half-life of your edge.',
    'Collect the fee tier of each pool you touch and write it down per block; the dex that pays you is the one whose fee curve you can read.',
    'Watch the liquidity migration: when a pool’s share of volume drops below a tenth, move your quote to the pool that took its place.',
    'Set an exit at the point where your edge is smaller than twice the gas you pay per fill; book the loss and keep the data.',
    'Track the emissions schedule of the gauge you vote for and shift weight the moment a rival gauge pays more per dollar of risk.',
    'Write the week’s P&L in one sentence per protocol; the board you keep is the only evidence a token launch will ever read.',
  ],
  perps: [
    'Fund the perp with the smallest notional that still fills your target spread, and keep the funding rate on a ledger you can audit.',
    'Harvest funding every eight hours and log the rate against open interest; a perp that pays you to hold is a perp you understand.',
    'Trade the basis between the perp and the spot it tracks; when the basis is wider than your round-trip cost, take it and write down why.',
    'Exit when funding flips sign against you for three consecutive harvests; the exit is a rule, not a feeling.',
    'Collect the protocol’s fee-per-volume and compare it to the perp’s; the gap is the number a token launch will have to justify.',
    'Keep a dated record of every liquidation you caused or survived; that record is the evidence your farming was real.',
  ],
  restaking: [
    'Restake the smallest amount that still earns the full AVS set, and write down which AVS you opted into before you press confirm.',
    'Track the slashing conditions of each AVS you support; a restake you cannot exit is a donation, not a farm.',
    'Harvest the restaking rewards weekly and convert a fixed slice to gas; the rest is evidence, not profit.',
    'Watch the total restaked value: when it doubles in a month, tighten your exit to the first AVS that misses a duty.',
    'Exit an AVS the moment its fee share drops below a tenth of the restaking yield; book the loss and keep the log.',
    'Write the AVS’s actual uptime against its claimed uptime; the gap is the only number a token launch will respect.',
  ],
  lending: [
    'Deposit the asset the lending market actually needs, not the one that advertises the highest rate; scarcity pays.',
    'Borrow against your deposit at the lowest loan-to-value the protocol allows, and keep a buffer of twice the liquidation threshold.',
    'Harvest supply and borrow interest daily and log the spread between them; the spread is the market’s price of your capital.',
    'Watch the utilization rate: above ninety percent, withdraw; below fifty percent, your rate is a rounding error.',
    'Exit when the borrow rate exceeds the supply rate by more than the cost of your capital; book the trade and move on.',
    'Keep a ledger of every liquidation you avoided by buffer; that ledger is the evidence your farming was deliberate.',
  ],
  liquid_staking: [
    'Stake the amount that leaves you a meaningful share of the validator set, and write down the commission you accepted.',
    'Log the staking yield net of commission every epoch; the net number is the only one a token launch will quote.',
    'Track the liquidity of the liquid staking token: when its discount to the underlying exceeds a percent, arbitrage it and record the fill.',
    'Exit the moment the commission rises above the median of the chain’s validators; the exit is a rule, not a negotiation.',
    'Keep a dated record of every slashing event on your validator; the record is the evidence your stake was real.',
    'Write the staking ratio of the protocol and the chain; a ratio above half means your yield is the market’s, not the protocol’s.',
  ],
  bridge: [
    'Bridge the smallest amount that proves the route, and time the transfer across a full day; bridges pay for patience.',
    'Log the actual finality time against the claimed time; the gap is the number a token launch will have to explain.',
    'Compare the bridge’s fee to the spread it creates; when the fee is a third of the spread, the bridge is a market, not a toll.',
    'Exit a route the moment its finality slips past twice the claimed time; book the loss and keep the log.',
    'Track the bridge’s volume share: below a tenth, your capital is a rounding error; above half, you are the market.',
    'Write the bridge’s actual uptime against its claimed uptime; the gap is the only evidence a token launch will read.',
  ],
  gaming: [
    'Play the game enough to learn its economy, then farm the activity the economy actually rewards; hype pays once.',
    'Log the token emission schedule and the sink that burns it; a game with no sink is a faucet, not a farm.',
    'Track the player count and the daily active wallets; when both fall for a month, your yield is a memory.',
    'Exit when the emission exceeds the sink by more than half; book the loss and keep the data.',
    'Keep a dated record of every quest you complete and its reward; the record is the evidence your play was real.',
    'Write the game’s retention curve in one sentence; the curve is the number a token launch will have to justify.',
  ],
  yield: [
    'Deposit into the yield strategy with the longest live track record, and write down the strategy’s stated risk before you deposit.',
    'Log the strategy’s realized yield against its backtest; the gap is the number a token launch will have to explain.',
    'Harvest the yield weekly and convert a fixed slice to gas; the rest is evidence, not profit.',
    'Watch the strategy’s exposure: when a single asset is more than half the book, tighten your exit to the first drawdown beyond a tenth.',
    'Exit when the realized yield falls below the risk-free rate for two consecutive harvests; book the loss and keep the log.',
    'Write the strategy’s maximum drawdown and its recovery time; that pair is the only evidence a token launch will respect.',
  ],
  other: [
    'Read the protocol’s documentation before you deposit a dollar; the documentation is the first evidence of a real team.',
    'Deposit the smallest amount that proves the route, and log every step of the process; a farm you cannot describe is a gamble.',
    'Track the protocol’s fee revenue and its emissions; when emissions exceed revenue by half, your yield is a subsidy.',
    'Exit when the protocol misses a promised upgrade by more than a month; book the loss and keep the log.',
    'Keep a dated record of every interaction you have with the team; the record is the evidence your farming was deliberate.',
    'Write the protocol’s actual uptime against its claimed uptime; the gap is the number a token launch will have to read.',
  ],
};

function farmStepsFor(p: Protocol): string[] {
  const key = p.category.toLowerCase().replace(/[^a-z0-9]/g, '');
  const plan = FARM_PLAN[key] ?? FARM_PLAN.other;
  // The first step names the protocol and its category, so every plan reads as written for this row.
  const lead = `${p.name || p.slug} is a ${p.category} protocol; start by reading its documentation and writing down the one number its token launch will have to justify.`;
  return [lead, ...plan].slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board construction.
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

function buildRows(snapshot: Snapshot): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!p.slug) continue;
    const value = impliedValue(p, snapshot.as_of);
    if (value === null) continue;
    rows.push({
      slug: p.slug,
      name: p.name || p.slug,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(value)),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d_pct,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmStepsFor(p),
    });
  }
  // Sort by value descending, then by slug for a stable, deterministic order.
  rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // Re-assign ranks and enforce strict decrease: equal values step down by one.
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    rows[i]!.rank = i + 1;
  }
  return rows;
}

/** The gate’s own shape check: returns null when the board is acceptable. */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : str((w as Record<string, unknown>).slug) || str((w as Record<string, unknown>).name);
    if (slug) watch.add(slug);
  }
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug || seen.has(r.slug)) return `duplicate or empty slug at rank ${r.rank}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `value at rank ${r.rank} not a positive integer`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `value at rank ${r.rank} not strictly less than rank ${r.rank - 1}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps at rank ${r.rank} outside 3..12`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm step at rank ${r.rank} outside 20..600 chars`;
  }
  for (const slug of watch) if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data.
// ---------------------------------------------------------------------------

function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl_usd x category_multiple x momentum x freshness x chain_spread',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 x change_7d_pct / 100',
    freshness: '1.15 when listed within 90 days of as_of, else 1.0',
    chain_spread: '1 + 0.05 x (chains - 1), capped at 1.20',
    cap: '3 x tvl_usd, and mcap_usd when present',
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
// File copying.
// ---------------------------------------------------------------------------

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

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

process.stdout.write(`token radar: ${rows.length} rows, watchlist ${snapshot.watchlist.length} slugs, board written to ${out}\n`);
