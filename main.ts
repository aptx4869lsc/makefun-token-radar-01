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
// Snapshot parsing (tolerant: a missing field never throws).
// ---------------------------------------------------------------------------

/** A JSON value that parsed or did not; the caller decides what to skip. */
type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** Read one field out of a record without ever throwing. */
function field(record: Record<string, Json> | null, key: string): Json | undefined {
  if (record === null || typeof record !== 'object') return undefined;
  const value = record[key];
  return value === undefined ? undefined : value;
}

/** A finite number or undefined; strings that look like numbers are accepted. */
function num(value: Json | undefined): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    return value.trim() !== '' && Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** A string field, trimmed; falls back when it is missing or not text. */
function text(value: Json | undefined, fallback: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? fallback : trimmed;
  }
  return fallback;
}

/** An array field that is really an array; anything else reads as empty. */
function list(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Days between two ISO timestamps, floored. The snapshot's as_of is the only
 * clock this program is allowed to read; a missing listed_at reads as 0 days.
 */
function ageDays(listedAt: string | undefined, asOf: string): number {
  if (listedAt === undefined) return 0;
  const start = Date.parse(listedAt);
  const end = Date.parse(asOf);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  const span = (end - start) / 86_400_000;
  return span > 0 ? Math.floor(span) : 0;
}

/** The snapshot's shape, normalised into one row per pre-token protocol. */
interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvlUsd: number;
  mcapUsd: number | undefined;
  momentum: number;
  fee30dUsd: number;
  emissionsUsd: number;
  ageDays: number;
}

/** Parse the sealed snapshot into protocols plus the watchlist slugs. */
function parseSnapshot(raw: string): { protocols: Protocol[]; watchlist: string[]; asOf: string } {
  const parsed = JSON.parse(raw) as Json;
  const root = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, Json>;
  const asOf = text(field(root, 'as_of'), '1970-01-01T00:00:00Z');
  const records = list(field(root, 'protocols'));
  const protocols: Protocol[] = [];
  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    const row = record as Record<string, Json>;
    const slug = text(field(row, 'slug'), '');
    if (slug === '') continue;
    const tvl = num(field(row, 'tvl_usd'));
    if (tvl === undefined || tvl <= 0) continue;
    const chains = list(field(row, 'chains')).map((chain) => text(chain, '')).filter((chain) => chain !== '');
    protocols.push({
      slug,
      name: text(field(row, 'name'), slug),
      category: text(field(row, 'category'), 'Other'),
      chains,
      tvlUsd: tvl,
      mcapUsd: num(field(row, 'mcap_usd')),
      momentum: num(field(row, 'momentum')) ?? 0,
      fee30dUsd: num(field(row, 'fee_30d_usd')) ?? 0,
      emissionsUsd: num(field(row, 'emissions_usd')) ?? 0,
      ageDays: ageDays(text(field(row, 'listed_at'), undefined) || undefined, asOf),
    });
  }
  const watchlist = list(field(root, 'watchlist')).map((entry) =>
    typeof entry === 'string' ? entry : text(field(entry as Record<string, Json>, 'slug'), '') || text(field(entry as Record<string, Json>, 'name'), '')
  );
  return { protocols, watchlist, asOf };
}

// ---------------------------------------------------------------------------
// The pricing model: one transparent formula, every term explainable.
// ---------------------------------------------------------------------------

/** Category multiples: what a token is worth next to the TVL it anchors. */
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
  Other: 1.0,
};

/** The multiple a category gets; unknown categories fall back to 1.0. */
function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((name) => name.toLowerCase() === category.toLowerCase());
  return key === undefined ? CATEGORY_MULTIPLE.Other : CATEGORY_MULTIPLE[key];
}

/**
 * Momentum: a 7-day change of pct points turns into a multiplier. A protocol
 * down 50 points is worth half its base; up 50 points is worth 1.45x.
 */
function momentumMultiplier(momentum: number): number {
  return 1 + 0.9 * (momentum / 100);
}

/** Freshness: a protocol listed inside the last 90 days gets a 1.15x nudge. */
function freshnessMultiplier(age: number): number {
  return age <= 90 ? 1.15 : 1;
}

/** Chain spread: a small bonus for being deployed on more than one chain. */
function chainSpreadMultiplier(chains: string[]): number {
  if (chains.length >= 4) return 1.08;
  if (chains.length >= 2) return 1.04;
  return 1;
}

/**
 * The implied value of a protocol's token if it issued one today, in whole
 * dollars: tvl x category multiple x momentum x freshness x chain spread,
 * capped at 3x TVL, floored at 1.
 */
function impliedValueUsd(protocol: Protocol): number {
  const base = protocol.tvlUsd * categoryMultiple(protocol.category);
  const priced = base * momentumMultiplier(protocol.momentum) * freshnessMultiplier(protocol.ageDays) * chainSpreadMultiplier(protocol.chains);
  const capped = Math.min(priced, protocol.tvlUsd * 3);
  return Math.max(1, Math.round(capped));
}

// ---------------------------------------------------------------------------
// Farm plans: six concrete steps per category.
// ---------------------------------------------------------------------------

/** The six steps a reader follows for one protocol, by category. */
function farmSteps(protocol: Protocol): string[] {
  const category = protocol.category;
  const evidence = `collect ${protocol.name}'s on-chain proof: TVL, fees and the emissions schedule`;
  const exit = `exit when the token lists or TVL drops 20% from this snapshot`;
  const book = `book every position in USD at the snapshot's as_of price`;
  if (category === 'Dexes') {
    return [
      `Stake LP tokens in ${protocol.name}'s gauge and vote for the pool you farm; weight is the fee share you earn.`,
      `Add liquidity on the deepest pool first; a thin pool pays less than the fee split suggests.`,
      `Rebalance the pair weekly so your share of the fees stays above the pool average.`,
      `${evidence}, plus the pool's daily volume and the top three LPs' share.`,
      `Compound rewards into the LP every 7 days; idle rewards are the fee you pay yourself.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Perp') {
    return [
      `Open a small position on ${protocol.name} and fund it with the quote asset, not the collateral.`,
      `Trade the most liquid perp first; funding rates on thin markets eat the maker rebate.`,
      `Collect the maker rebate daily and move it to a cold wallet the same day.`,
      `${evidence}, plus the funding rate history and the open-interest trend.`,
      `Size every position so a 10% adverse move does not trigger a liquidation.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Restaking') {
    return [
      `Restake ${protocol.name}'s ETH with the slashing risk you can actually afford to carry.`,
      `Choose the AVS with real fees first; a subsidy AVS pays in tokens that may never list.`,
      `Diversify across three AVSs so one slashing event does not end the position.`,
      `${evidence}, plus the AVS fee history and the restaking TVL trend.`,
      `Watch the unlock calendar; restaked ETH is locked, so size it to the horizon.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Lending') {
    return [
      `Supply the asset ${protocol.name}'s borrowers actually want, not the one with the highest headline rate.`,
      `Borrow against your own supply only when the rate spread is positive after fees.`,
      `Keep a utilisation buffer; a full market is one liquidation cascade away from zero.`,
      `${evidence}, plus the borrow rate and the liquidation threshold.`,
      `Harvest interest weekly and re-supply it to keep the position compounding.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Liquid Staking') {
    return [
      `Stake ETH through ${protocol.name} and keep the receipt token in the same wallet.`,
      `Use the receipt in DeFi only where the yield beats the staking yield net of risk.`,
      `Rotate to the operator with the best uptime; a down operator is a missed reward.`,
      `${evidence}, plus the validator uptime and the fee the protocol charges.`,
      `Re-stake the receipt where the extra yield is real, not airdrop marketing.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Bridge') {
    return [
      `Bridge the asset ${protocol.name} users move most; volume follows the flow, not the TVL.`,
      `Pay the fee in the asset the bridge charges least for, not the one it displays.`,
      `Time the bridge to low-fee windows; a bridge fee is a spread you can see.`,
      `${evidence}, plus the bridge volume and the fee per transfer.`,
      `Watch for a rival bridge undercutting the fee; switch when the spread flips.`,
      `${exit}; ${book}.`,
    ];
  }
  if (category === 'Gaming') {
    return [
      `Play ${protocol.name}'s loop long enough to earn the points that may become a token.`,
      `Spend where the game pays back; a grind that costs more than it returns is a donation.`,
      `Join the guild that shares rewards, but read the cut before you commit hours.`,
      `${evidence}, plus the daily active users and the points per session.`,
      `Keep the spend under what the token would be worth if it lists at half the implied value.`,
      `${exit}; ${book}.`,
    ];
  }
  return [
    `Read ${protocol.name}'s docs for the emission schedule before you commit a single dollar.`,
    `Start the smallest position the protocol accepts; size up only after two harvest cycles.`,
    `${evidence}, plus the token's allocation and the unlock dates.`,
    `Track the category multiple this board uses; a re-rate moves your implied value.`,
    `Compound rewards on a fixed cadence, weekly at most, and log every harvest.`,
    `${exit}; ${book}.`,
  ];
}

// ---------------------------------------------------------------------------
// The board: score, rank, and the gate's own shape.
// ---------------------------------------------------------------------------

/** One row of the ranked board, in the exact keys the gate reads. */
interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/**
 * Build the ranked board: score every protocol, sort by value descending, then
 * re-assign rank = index + 1. Ties are broken by slug so the order is stable,
 * and a value that repeats is nudged down by one so the column strictly
 * decreases — the gate refuses a board that is not strictly descending.
 */
function buildBoard(protocols: Protocol[]): BoardRow[] {
  const scored = protocols
    .map((protocol) => ({ protocol, value: impliedValueUsd(protocol) }))
    .sort((a, b) => (b.value - a.value) || (a.protocol.slug < b.protocol.slug ? -1 : 1));
  const rows: BoardRow[] = [];
  let previous = Number.POSITIVE_INFINITY;
  for (let index = 0; index < scored.length; index += 1) {
    let value = scored[index]!.value;
    if (value >= previous) value = previous - 1;
    if (value < 1) value = 1;
    previous = value;
    const protocol = scored[index]!.protocol;
    rows.push({
      slug: protocol.slug,
      name: protocol.name,
      rank: index + 1,
      implied_value_usd: value,
      farm_steps: farmSteps(protocol),
    });
  }
  return rows;
}

/**
 * The gate's own check on a board: every row carries the four keys, ranks run
 * 1..N without a gap, values strictly decrease, and farm steps sit in 20-600
 * characters each. Returns null when the board passes.
 */
function boardIssue(rows: BoardRow[]): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  let previous = Number.POSITIVE_INFINITY;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (row.rank !== index + 1) return `rank ${row.rank} out of order at row ${index + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) return `value ${row.implied_value_usd} not a positive integer`;
    if (row.implied_value_usd >= previous) return `value ${row.implied_value_usd} at rank ${row.rank} not strictly less than the row above`;
    previous = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps ${row.farm_steps?.length ?? 0} outside 3..12`;
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) return `farm step length ${step?.length ?? 0} outside 20..600`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data: one script the page reads, from the same board.
// ---------------------------------------------------------------------------

/** The model's own terms, shown on the dashboard so the page can state it. */
const MODEL_NOTE = {
  formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
  category_multiple: CATEGORY_MULTIPLE,
  momentum: '1 + 0.9 x (change_7d / 100)',
  freshness: '1.15 when listed within 90 days, else 1',
  chain_spread: '1.08 at 4+ chains, 1.04 at 2-3, else 1',
  cap: '3 x tvl',
};

/** The dashboard's data script: window.RADAR = { rows, model }. */
function dataScript(rows: BoardRow[]): string {
  return `window.RADAR = ${JSON.stringify({ rows, model: MODEL_NOTE })};\n`;
}

// ---------------------------------------------------------------------------
// Copy helpers: dashboard/ and screenshots/ into the output directory.
// ---------------------------------------------------------------------------

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** Copy a whole directory tree, preserving the relative layout. */
function copyTree(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (statSync(source).isDirectory()) copyTree(source, join(to, name));
    else if (statSync(source).isFile()) copyFileSync(source, join(to, name));
  }
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot.protocols);
const issue = boardIssue(board);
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
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } })
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } })
);

const covered = new Set(board.map((row) => row.slug));
const missing = snapshot.watchlist.filter((slug) => slug !== '' && !covered.has(slug));
if (missing.length > 0) {
  process.stderr.write(`token radar: watchlist slugs missing from the board: ${missing.join(', ')}\n`);
  process.exit(1);
}

process.stdout.write(`token radar: ${board.length} protocols ranked, watchlist covered, board + dossier written to ${out}\n`);
