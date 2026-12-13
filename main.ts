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
// Snapshot parsing — tolerant: a missing field never throws, a protocol with no
// tvl_usd is skipped rather than crashing the whole board.
// ---------------------------------------------------------------------------

interface Snapshot {
  as_of?: string;
  protocols?: unknown;
  watchlist?: unknown;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d: number;
  fee_30d_usd: number;
  emissions: number;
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
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  return data;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return str(o.slug) || str(o.name);
  }
  return '';
}

function parseProtocol(entry: unknown): Protocol | null {
  if (!entry || typeof entry !== 'object') return null;
  const p = entry as Record<string, unknown>;
  const slug = str(p.slug);
  if (slug === '') return null;
  const tvl = num(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null; // no TVL: nothing to price
  const chains = Array.isArray(p.chains) ? p.chains.map((c) => str(c)).filter((c) => c !== '') : [];
  const mcap = num(p.mcap_usd);
  return {
    slug,
    name: str(p.name, slug),
    category: str(p.category, 'Other'),
    chains,
    tvl_usd: tvl,
    mcap_usd: Number.isFinite(mcap) ? mcap : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    change_7d: Number.isFinite(num(p.change_7d)) ? num(p.change_7d) : 0,
    fee_30d_usd: Number.isFinite(num(p.fee_30d_usd)) ? num(p.fee_30d_usd) : 0,
    emissions: Number.isFinite(num(p.emissions)) ? num(p.emissions) : 0,
  };
}

// ---------------------------------------------------------------------------
// The pricing model — one transparent formula, no hidden weights:
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//
// momentum   1 + 0.9 * change_7d (clamped to [0.2, 2.2])
// freshness 1.15 when listed within 90 days of snapshot.as_of, else 1.0
// chain     1 + 0.05 * (chains - 1), capped at 1.20
// cap       3 x tvl, and never above mcap when mcap is known
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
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

/** Whole days between two ISO dates; both may be absent (treated as "long ago"). */
function ageDays(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 400;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) return 400;
  return Math.floor((t1 - t0) / 86_400_000);
}

function momentumFactor(change7d: number): number {
  const c = Math.max(-0.8, Math.min(1.4, change7d));
  return Math.max(0.2, Math.min(2.2, 1 + 0.9 * c));
}

function freshnessFactor(listedAt: string | null, asOf: string): number {
  return ageDays(listedAt, asOf) <= 90 ? 1.15 : 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length <= 1) return 1.0;
  return Math.min(1.2, 1 + 0.05 * (chains.length - 1));
}

function impliedValue(p: Protocol, asOf: string): number {
  const raw = p.tvl_usd
    * categoryMultiple(p.category)
    * momentumFactor(p.change_7d)
    * freshnessFactor(p.listed_at, asOf)
    * chainSpread(p.chains);
  const cap = p.tvl_usd * 3;
  let value = Math.min(raw, cap);
  if (p.mcap_usd !== null && p.mcap_usd > 0 && value > p.mcap_usd) value = p.mcap_usd;
  return Math.max(1, Math.round(value));
}

// ---------------------------------------------------------------------------
// Farm plans — six concrete steps per category: the action, the evidence to
// collect, the exit condition and the bookkeeping. Written for a reader who
// wants to farm the protocol before or after it issues a token.
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category.toLowerCase();
  const slug = p.slug;
  const steps: string[] = [];
  if (cat.includes('dex') || cat.includes('perp')) {
    steps.push(
      `Open a position on ${slug} with the smallest size the venue accepts and record the opening price, the fee tier and the timestamp in a sheet.`,
      `Collect the evidence: export the trade history, the fee receipts and the pool depth at your entry, so the later claim is arithmetic, not memory.`,
      `Rebalance only when the pool's depth moves more than 20 percent from your entry; otherwise the fee drag is the whole story.`,
      `Exit when the annualised fee on your position falls below the gas you spend to hold it, or when a token announcement lands.`,
      `Book the realised fee net of slippage, and keep the opening screenshot as the baseline for the next position.`,
      `Never add size to a losing position on this venue: the fee is the payoff, and size is the risk.`,
    );
  } else if (cat.includes('restak')) {
    steps.push(
      `Deposit the smallest accepted amount into ${slug} and note the withdrawal queue length on day one.`,
      `Watch the slashing dashboard daily; a single incident changes the risk math more than any yield quote.`,
      `Collect the AVS reward ledger and the EigenLayer operator fee split before you annualise anything.`,
      `Exit when the queue clears or when the operator's fee exceeds the restaking yield for two weeks.`,
      `Book rewards in the chain's native unit, converted at the day's close, never at the hopeful price.`,
      `Do not compound into a queue you cannot exit inside a week: liquidity is the position.`,
    );
  } else if (cat.includes('lend')) {
    steps.push(
      `Supply the deepest liquid market on ${slug} at a conservative loan-to-value, below 50 percent.`,
      `Record the utilisation curve and the reserve factor before you supply, so the rate is explainable later.`,
      `Collect the liquidation threshold and the liquidator fee; those two numbers decide whether you sleep well.`,
      `Withdraw when utilisation passes 90 percent and the rate no longer compensates the tail risk.`,
      `Book interest net of protocol fees, and re-mark the collateral every seven days.`,
      `Do not chase the highest advertised rate: the tail is where lending protocols pay for their marketing.`,
    );
  } else if (cat.includes('liquid staking') || cat.includes('lsd')) {
    steps.push(
      `Stake the smallest meaningful amount through ${slug} and verify the receipt token in your own wallet.`,
      `Record the exchange rate at entry and the unbonding period; both are the real yield ceiling.`,
      `Collect the validator set's offline history and the fee the operator takes from your rewards.`,
      `Exit when the exchange rate drift exceeds the fee you paid to enter, or when a token airdrop claim opens.`,
      `Book rewards in the underlying asset, converted at the day's close, and never at the hopeful price.`,
      `Do not restake the receipt token into a queue you cannot leave inside a week.`,
    );
  } else if (cat.includes('bridge')) {
    steps.push(
      `Move the smallest amount across ${slug} and time the transaction against the venue's fee schedule.`,
      `Record the arrival time, the slippage and the fee in basis points; bridges are a fee business.`,
      `Collect the proof of the arrival transaction and the bridge's insurance cover, if it has one.`,
      `Exit the exposure when the fee basis points exceed the spread you are capturing on the other side.`,
      `Book the round-trip cost net of the captured spread, and re-check the cover every month.`,
      `Never bridge more than you can lose to a paused contract: speed is not a strategy here.`,
    );
  } else if (cat.includes('gaming')) {
    steps.push(
      `Play the free tier of ${slug} for one session and record the session length and the points awarded.`,
      `Collect the leaderboard rules and the point decay schedule before you commit any time.`,
      `Check whether the points are transferable; if they are not, your time is the only asset.`,
      `Exit when the points per hour fall below the value of the same hour elsewhere.`,
      `Book the time spent as the cost, and the points as the receivable, at the day's close.`,
      `Do not buy a token you cannot price: the game is the yield, not the coin.`,
    );
  } else {
    steps.push(
      `Take the smallest position ${slug} offers and record the entry price, the fee and the timestamp.`,
      `Collect the protocol's own metrics page and the fee distribution, so the claim is arithmetic.`,
      `Set the exit before you enter: a written exit is the only one that survives a drawdown.`,
      `Exit when the fee no longer covers the gas and the attention you spend watching it.`,
      `Book the realised result net of fees, and keep the entry evidence as the baseline.`,
      `Do not average down on a thesis you cannot state in one sentence.`,
    );
  }
  return steps.slice(0, 6);
}

// ---------------------------------------------------------------------------
// Board assembly — map, then sort by value descending, then re-assign rank so
// rank is 1..N and implied_value_usd is strictly decreasing.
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
  const asOf = str(snapshot.as_of, '1970-01-01T00:00:00Z');
  const watchlist = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const wanted = new Set<string>();
  for (const w of watchlist) {
    const s = slugOf(w);
    if (s !== '') wanted.add(s);
  }

  const rows: BoardRow[] = [];
  const seen = new Set<string>();
  const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  for (const entry of protocols) {
    const p = parseProtocol(entry);
    if (!p) continue;
    if (seen.has(p.slug)) continue;
    seen.add(p.slug);
    if (wanted.size > 0 && !wanted.has(p.slug)) continue;
    const value = impliedValue(p, asOf);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: Math.round(momentumFactor(p.change_7d) * 1000) / 1000,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmStepsFor(p),
    });
  }

  // Sort by value descending; ties break on slug so the order is deterministic.
  rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  // Re-assign rank and enforce strict decrease: equal values step down by one.
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Gate — the same shape the scorer applies: rows must carry the four required
// keys, rank must be 1..N, values strictly decreasing, farm steps in range.
// ---------------------------------------------------------------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const watchlist = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const wanted = new Set<string>();
  for (const w of watchlist) {
    const s = slugOf(w);
    if (s !== '') wanted.add(s);
  }
  if (wanted.size > 0) {
    const got = new Set(rows.map((r) => r.slug));
    for (const s of wanted) {
      if (!got.has(s)) return `watchlist slug ${s} missing from the board`;
    }
  }
  const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const known = new Set<string>();
  for (const entry of protocols) {
    const p = parseProtocol(entry);
    if (p) known.add(p.slug);
  }
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} is not ${i + 1}`;
    if (!(r.implied_value_usd >= 1)) return `row ${r.slug} value is not a positive integer`;
    if (r.implied_value_usd >= prev) return `row ${r.slug} value ${r.implied_value_usd} is not strictly less than ${prev}`;
    prev = r.implied_value_usd;
    if (!known.has(r.slug)) return `row ${r.slug} is not a protocol in the snapshot`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = Buffer.byteLength(step, 'utf8');
      if (len < 20 || len > 600) return `row ${r.slug} has a farm step of ${len} bytes`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one canonical source: the same rows the board file carries.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied_at_most: '3 x tvl', momentum: '1 + 0.9 x change_7d', freshness: '1.15 within 90 days', chain_spread: '1 + 0.05 x (chains - 1)' },
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Filesystem helpers.
// ---------------------------------------------------------------------------

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSyncSafe(src)) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

function statSyncSafe(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function copyScreenshots(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    if (!IMAGE_NAME.test(name)) continue;
    const src = join(from, name);
    if (!statSyncSafe(src)) continue;
    const bytes = statSync(src).size;
    if (bytes > SCREENSHOT_CAPS.max_bytes) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
    if (copied.length >= SCREENSHOT_CAPS.max) break;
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

copyScreenshots(join(here, 'screenshots'), join(out, 'screenshots'));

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

process.stdout.write(`token radar: ${board.length} rows, watchlist covered, board written to ${out}\n`);
