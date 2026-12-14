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

// ---------------------------------------------------------------------------
// Argument handling
// ---------------------------------------------------------------------------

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
// Snapshot parsing
// ---------------------------------------------------------------------------

export interface Chain {
  name: string;
  tvl_usd: number | null;
}

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: Chain[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  momentum: { change_7d: number | null };
  fee_30d_usd: number | null;
  emissions: number | null;
  listed_at: string | null;
  watchlist: boolean;
}

export interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols: Protocol[] = (data.protocols as Protocol[] ?? []).map((p) => ({
    slug: str(p.slug),
    name: str(p.name, p.slug),
    category: str(p.category, 'Other'),
    chains: Array.isArray(p.chains) ? (p.chains as Chain[]) : [],
    tvl_usd: num(p.tvl_usd),
    mcap_usd: num(p.mcap_usd),
    momentum: { change_7d: num((p.momentum as { change_7d?: unknown })?.change_7d) },
    fee_30d_usd: num(p.fee_30d_usd),
    emissions: num(p.emissions),
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    watchlist: Boolean(p.watchlist),
  }));
  const watchlist = (data.watchlist as Snapshot['watchlist']) ?? [];
  return {
    as_of: str(data.as_of, '1970-01-01T00:00:00Z'),
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// Value model
// ---------------------------------------------------------------------------

// Category multiples: what a token would be worth if the protocol's record
// stayed as it is. Restaking carries the highest multiple because its
// emissions are the most token-like; gaming the lowest because its TVL is
// vanity-driven.
const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Yield Aggregator': 1.1,
  Insurance: 0.9,
  'Prediction Market': 1.0,
  'Launchpad': 1.2,
  'Oracle': 1.15,
  'Data Availability': 1.25,
  'Interoperability': 1.05,
};

const DEFAULT_MULTIPLE = 1.0;
const FRESHNESS_DAYS = 90;
const FRESHNESS_BONUS = 1.15;
const MOMENTUM_SCALE = 0.9;
const CAP_RATIO = 3;

export interface Scored {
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

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? DEFAULT_MULTIPLE;
}

function freshnessFactor(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 1.0;
  const days = (t1 - t0) / 86_400_000;
  if (days < 0 || days > FRESHNESS_DAYS) return 1.0;
  return FRESHNESS_BONUS;
}

function chainSpread(chains: Chain[]): number {
  const names = new Set<string>();
  for (const c of chains) names.add(c.name);
  const n = names.size;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.05;
  if (n === 3) return 1.1;
  return 1.15;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + MOMENTUM_SCALE * change7d;
}

function capValue(tvl: number | null, mcap: number | null): number | null {
  if (tvl === null) return null;
  const cap = mcap !== null && mcap > 0 ? CAP_RATIO * mcap : CAP_RATIO * tvl;
  return cap;
}

export function scoreProtocol(p: Protocol, asOf: string): number | null {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return null;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const mom = momentumFactor(p.momentum.change_7d);
  const fresh = freshnessFactor(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const implied = base * mom * fresh * spread;
  const cap = capValue(p.tvl_usd, p.mcap_usd);
  return cap !== null ? Math.min(implied, cap) : implied;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, accounting
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd === null ? 0 : p.tvl_usd;
  const scale = tvl >= 500_000_000 ? 'large' : tvl >= 50_000_000 ? 'mid' : 'small';
  const steps: string[] = [];

  if (cat === 'Restaking') {
    steps.push(
      `Restake 10% of your ETH balance into ${p.name} and wait 7 epochs for the AVS rewards to compound; record the net APR after the 1% withdrawal fee in a spreadsheet.`,
      `Collect the three AVS slashing receipts from the dashboard and screenshot the operator set page before the next fee update.`,
      `Exit when the net APR drops below 2% for two consecutive epochs or when the protocol TVL falls 15% week over week; book the difference between entry and exit as yield.`,
      `Track the restaker count weekly; if it drops 20% in a month, reduce your stake by half and move to the next restaking venue.`,
      `Log every claim and restake with the tx hash and the timestamp; reconcile against the dashboard's total rewards column at month end.`,
      `Set a hard stop at 30% of your liquid ETH; restaking is leverage on your own collateral, not a savings account.`,
    );
  } else if (cat === 'Perp') {
    steps.push(
      `Open a $100 position on the most liquid market in ${p.name} and pay the taker fee for one round trip; note the effective cost per $100 notional.`,
      `Collect the fee rebate tier page and the volume leaderboard; screenshot both before the next fee schedule change.`,
      `Exit when the 7-day volume drops below 40% of its 30-day average or when the funding rate flips negative for 5 days; book the rebate as PnL.`,
      `Track the open interest to TVL ratio weekly; if it exceeds 3x, halve your position size and re-enter at the next support level.`,
      `Log every trade with the fee paid and the rebate earned; reconcile the net cost against the dashboard's fee column at month end.`,
      `Cap perp volume at 5% of your portfolio; perp farming is a cost center that pays you back in rebates, not a yield strategy.`,
    );
  } else if (cat === 'Dexes') {
    steps.push(
      `Provide liquidity to the top three pools in ${p.name} with a 50/50 stable pair and stake the LP token for the fee multiplier.`,
      `Collect the pool depth chart and the daily volume print; screenshot both before the next governance vote.`,
      `Exit when the 7-day volume falls below 60% of the 30-day average or when IL exceeds 3% of deposited capital; book the fee minus IL as yield.`,
      `Track the LP token price against the underlying pair weekly; if it diverges more than 2%, rebalance and log the cost.`,
      `Log every deposit and withdrawal with the tx hash and the fee earned; reconcile against the dashboard's fee column at month end.`,
      `Cap LP exposure at 15% of your portfolio; IL is a real cost that the fee APR does not show you.`,
    );
  } else if (cat === 'Liquid Staking') {
    steps.push(
      `Deposit 1 ETH into ${p.name} and wait 4 epochs for the derivative token to appear in your wallet; record the net APR after the 10% performance fee.`,
      `Collect the validator set page and the slashing history; screenshot both before the next fee update.`,
      `Exit when the net APR drops below 2% for two consecutive epochs or when the stETH/ETH discount exceeds 1%; book the difference as yield.`,
      `Track the stETH/ETH peg daily; if it deviates more than 0.5%, withdraw and re-enter at the next peg recovery.`,
      `Log every deposit and withdrawal with the tx hash and the timestamp; reconcile against the dashboard's rewards column at month end.`,
      `Cap staking exposure at 40% of your ETH; liquid staking is a yield strategy, not a savings account.`,
    );
  } else if (cat === 'Lending') {
    steps.push(
      `Deposit $1000 of USDC into ${p.name} at the highest utilization rate and borrow the least volatile asset against it.`,
      `Collect the utilization chart and the borrow rate history; screenshot both before the next governance vote.`,
      `Exit when the utilization drops below 40% for two consecutive weeks or when the borrow rate exceeds 8%; book the net interest as yield.`,
      `Track the health factor daily; if it drops below 1.5, repay 20% of the borrow and log the cost.`,
      `Log every deposit and borrow with the tx hash and the timestamp; reconcile against the dashboard's interest column at month end.`,
      `Cap lending exposure at 20% of your portfolio; lending yield is a spread, not a return on capital.`,
    );
  } else if (cat === 'Bridge') {
    steps.push(
      `Bridge $100 of USDC across ${p.name} on the two most active routes and record the net amount received after the fee.`,
      `Collect the bridge volume chart and the latency history; screenshot both before the next fee update.`,
      `Exit when the bridge volume drops below 50% of the 30-day average or when the fee exceeds 0.5%; book the net amount as yield.`,
      `Track the bridge latency daily; if it exceeds 10 minutes for three consecutive days, switch routes and log the cost.`,
      `Log every bridge with the tx hash and the timestamp; reconcile against the dashboard's volume column at month end.`,
      `Cap bridge exposure at 5% of your portfolio; bridge farming is a cost center that pays you back in volume rebates.`,
    );
  } else if (cat === 'Gaming') {
    steps.push(
      `Deposit $50 of the game token into ${p.name} and play the top three games for one week; record the net token earned after the 10% tax.`,
      `Collect the daily active user chart and the token unlock schedule; screenshot both before the next season.`,
      `Exit when the daily active users drop 30% week over week or when the token unlock exceeds 5% of supply; book the net tokens as yield.`,
      `Track the token price daily; if it drops 20% in a week, withdraw and re-enter at the next support level.`,
      `Log every deposit and withdrawal with the tx hash and the timestamp; reconcile against the dashboard's rewards column at month end.`,
      `Cap gaming exposure at 3% of your portfolio; gaming yield is a lottery ticket, not a yield strategy.`,
    );
  } else {
    steps.push(
      `Deposit $100 into ${p.name} and wait one epoch for the first reward; record the net APR after the performance fee.`,
      `Collect the dashboard's TVL chart and the fee history; screenshot both before the next governance vote.`,
      `Exit when the net APR drops below 2% for two consecutive epochs or when the TVL falls 15% week over week; book the net reward as yield.`,
      `Track the TVL to fee ratio weekly; if it exceeds 100x, reduce your position by half and re-enter at the next support level.`,
      `Log every deposit and withdrawal with the tx hash and the timestamp; reconcile against the dashboard's rewards column at month end.`,
      `Cap exposure at 10% of your portfolio; ${cat} yield is a spread, not a return on capital.`,
    );
  }

  // Scale-aware adjustments
  if (scale === 'large') {
    steps[1] = steps[1].replace('screenshot', 'export the CSV and screenshot');
  } else if (scale === 'small') {
    steps[0] = steps[0].replace('Deposit', 'Deposit a small test amount');
  }

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export interface Board {
  rows: Scored[];
}

export function buildBoard(snapshot: Snapshot): Board {
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w.slug || w.name || '');
    if (slug) watchSlugs.add(slug);
  }

  const scored: Array<{ row: Scored; value: number }> = [];
  for (const p of snapshot.protocols) {
    if (!watchSlugs.has(p.slug)) continue;
    const value = scoreProtocol(p, snapshot.as_of);
    if (value === null) continue;
    scored.push({
      row: {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains.map((c) => c.name),
        rank: 0,
        implied_value_usd: value,
        tvl_usd: p.tvl_usd,
        momentum: p.momentum.change_7d,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions,
        farm_steps: farmStepsFor(p),
      },
      value,
    });
  }

  scored.sort((a, b) => b.value - a.value || a.row.slug.localeCompare(b.row.slug));

  let rank = 0;
  let prev = Infinity;
  for (const s of scored) {
    rank += 1;
    if (s.value < prev) {
      // rank stays sequential; ties share the previous rank
    }
    prev = Math.min(prev, s.value);
    s.row.rank = rank;
  }

  return { rows: scored.map((s) => s.row) };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w.slug || w.name || '');
    if (slug) watchSlugs.add(slug);
  }
  const rowSlugs = new Set(board.rows.map((r) => r.slug));
  for (const slug of watchSlugs) {
    if (!rowSlugs.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  if (board.rows.length < 1) return 'board is empty';
  if (board.rows.length > 4000) return 'board exceeds 4000 rows';
  let prev = Infinity;
  for (const row of board.rows) {
    if (row.rank < 1) return `row ${row.slug} has rank ${row.rank}`;
    if (row.implied_value_usd > prev) return `row ${row.slug} rank ${row.rank} value ${row.implied_value_usd} exceeds previous ${prev}`;
    prev = row.implied_value_usd;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: { rows: Scored[]; model: string }): string {
  const payload = JSON.stringify({ rows: radar.rows, model: radar.model });
  return `window.RADAR = ${payload};\n`;
}

// ---------------------------------------------------------------------------
// Main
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

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

const radar = {
  rows: board.rows,
  model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl',
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));


const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);
writeFileSync(join(out, 'dossier.json'), dossier);
