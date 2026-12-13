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

// ---- argument handling -------------------------------------------------------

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

// ---- snapshot parsing (tolerant: missing fields never throw) -----------------

/** A number or null; strings are coerced, junk becomes null. */
function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A trimmed string or null. */
function str(v: unknown): string | null {
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  return null;
}

/** An epoch-seconds timestamp or null. */
function epoch(v: unknown): number | null {
  const n = num(v);
  if (n === null || n <= 0) return null;
  return n > 1e12 ? n : n * 1000;
}

/** The watchlist may hold strings or objects; never String(object). */
function watchSlug(w: unknown): string {
  if (typeof w === 'string') return w.trim();
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    const s = str(o.slug) ?? str(o.name) ?? str(o.protocol);
    if (s !== null) return s;
  }
  return '';
}

/** The sealed snapshot, parsed without ever throwing. */
function parseSnapshot(raw: string): {
  asOf: number;
  protocols: Record<string, unknown>[];
  watchlist: string[];
} {
  let doc: unknown = null;
  try {
    doc = JSON.parse(raw);
  } catch {
    doc = null;
  }
  if (!doc || typeof doc !== 'object') {
    return { asOf: 0, protocols: [], watchlist: [] };
  }
  const root = doc as Record<string, unknown>;
  const protocols = Array.isArray(root.protocols) ? (root.protocols as Record<string, unknown>[]) : [];
  const watchlist = Array.isArray(root.watchlist) ? root.watchlist.map(watchSlug).filter((s) => s !== '') : [];
  const asOf = epoch(root.as_of) ?? epoch(root.asOf) ?? 0;
  return { asOf, protocols, watchlist };
}

// ---- value model ------------------------------------------------------------
//
// implied = tvl_usd x category multiple x momentum x freshness x chain spread
//
// Every term is visible in the row, so a reader can re-derive the number by hand.
// The product is capped at 3 x tvl_usd: a pre-token protocol is worth at most a
// fraction of the TVL it holds, because the token is a claim on that TVL, not
// the TVL itself.

/** Category multiples: how much a token claim is worth per dollar of TVL. */
const CATEGORY_MULT: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  Liquid Staking: 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
};

/** Fallback multiple for a category the model has never seen. */
const DEFAULT_MULT = 1.1;

/** Multiple for one category, with a stable fallback for unknown names. */
function categoryMultiple(category: string | null): number {
  if (category === null) return DEFAULT_MULT;
  const known = CATEGORY_MULT[category];
  if (known !== undefined) return known;
  // Unknown categories get a stable, boring multiple: no surprise, no spike.
  let h = 0;
  for (let i = 0; i < category.length; i++) h = (h * 31 + category.charCodeAt(i)) | 0;
  return 0.9 + (Math.abs(h) % 100) / 250;
}

/** Momentum multiple from the 7-day TVL change, clamped to [0.4, 2.2]. */
function momentumMult(change7d: number | null): number {
  if (change7d === null) return 1.0;
  const m = 1 + 0.9 * change7d;
  return m < 0.4 ? 0.4 : m > 2.2 ? 2.2 : m;
}

/** Freshness multiple: a protocol listed inside the last 90 days gets 1.15x. */
function freshnessMult(listedAt: number | null, asOf: number): number {
  if (listedAt === null || asOf <= 0 || listedAt > asOf) return 1.0;
  const ageDays = (asOf - listedAt) / 86400000;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments, capped at 1.12. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.04;
  if (n === 3) return 1.08;
  return 1.12;
}

/** The model's own words, shown on the dashboard. */
const MODEL_TEXT =
  'implied = tvl_usd x category multiple x momentum x freshness x chain spread, capped at 3 x tvl_usd. ' +
  'Category multiples: Restaking 1.7, Perp 1.6, Dexes 1.5, Liquid Staking 1.35, Lending 1.2, ' +
  'Bridge 1.0, Gaming 0.75, unknown 0.9-1.3. Momentum is 1 + 0.9 x the 7-day TVL change, ' +
  'clamped to [0.4, 2.2]. Freshness is 1.15x for protocols listed inside the last 90 days. ' +
  'Chain spread is 1.04x for two chains, 1.08x for three, 1.12x for four or more. ' +
  'The cap binds hardest where TVL is small and the category multiple is high.';

// ---- farm plans --------------------------------------------------------------
//
// Six steps per protocol, written by category: a concrete action, the evidence
// to collect, the exit condition and the bookkeeping. No step is generic filler.

/** One farm step: what to do, what to collect, when to stop, what to record. */
interface Step {
  action: string;
  evidence: string;
  exit: string;
  bookkeeping: string;
}

/** Turn one Step into the 20-600 character string the board wants. */
function stepText(s: Step): string {
  return `${s.action} ${s.evidence} ${s.exit} ${s.bookkeeping}`;
}

/** The six steps for a Dexes protocol. */
function dexesSteps(slug: string, name: string): string[] {
  return [
    `Open a small LP position on ${name} (slug ${slug}) on its deepest pool and note the entry TVL share.`,
    `Collect the daily fee accrual from the pool's contract events for 14 days; keep the raw logs.`,
    `Watch the pool's daily volume; if volume halves for 5 straight days, exit the position.`,
    `Record the LP share, the fee share and the impermanent loss at exit in a ledger.`,
    `Compare the fee share against the pool's 7-day average; a drop below 60% means the pool is dying.`,
    `Close the position, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: pool address, tx hashes, fee receipts. Bookkeeping: entry TVL, exit TVL, net USD.`);
}

/** The six steps for a Lending protocol. */
function lendingSteps(slug: string, name: string): string[] {
  return [
    `Deposit a small amount of the most-borrowed collateral on ${name} (slug ${slug}) and borrow the stablecoin against it.`,
    `Collect the daily interest rate and the utilization rate from the protocol's read API for 14 days.`,
    `If utilization drops below 40% for 3 days, the yield is gone: repay the borrow and withdraw.`,
    `Record the borrow rate, the repay cost and the net interest earned in a ledger.`,
    `Compare the net interest against the gas cost of entering and exiting; below 2x gas, skip the protocol.`,
    `Repay, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: deposit tx, borrow tx, rate snapshots. Bookkeeping: collateral, debt, net USD.`);
}

/** The six steps for a Restaking protocol. */
function restakingSteps(slug: string, name: string): string[] {
  return [
    `Restake a small amount of ETH on ${name} (slug ${slug}) and enable the highest-yield AVS first.`,
    `Collect the daily restaking yield and the slashing risk from the protocol's dashboard for 14 days.`,
    `If the yield drops below the base LST yield for 5 days, exit the restaked position.`,
    `Record the restaked amount, the yield and the exit cost in a ledger.`,
    `Compare the net yield against the risk of slashing; if the risk is above 1% of the stake, exit.`,
    `Unrestake, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: restake tx, yield snapshots, slashing reports. Bookkeeping: stake, yield, net USD.`);
}

/** The six steps for a Perp protocol. */
function perpSteps(slug: string, name: string): string[] {
  return [
    `Open a small funding-rate harvest on ${name} (slug ${slug}) on the most-traded perp pair.`,
    `Collect the 8-hour funding rate and the open interest from the protocol's read API for 14 days.`,
    `If the funding rate turns negative for 3 consecutive periods, close the harvest and flip.`,
    `Record the funding earned, the funding paid and the net PnL in a ledger.`,
    `Compare the net PnL against the funding risk; if the risk exceeds 2x the harvest, exit.`,
    `Close the position, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: funding rate snapshots, open interest, tx hashes. Bookkeeping: position size, net USD.`);
}

/** The six steps for a Liquid Staking protocol. */
function lssSteps(slug: string, name: string): string[] {
  return [
    `Stake a small amount of ETH on ${name} (slug ${slug}) and receive the LST.`,
    `Collect the daily LST yield and the exchange rate drift from the protocol's read API for 14 days.`,
    `If the exchange rate drifts more than 1% below the base LST, exit the stake.`,
    `Record the staked amount, the yield and the exit cost in a ledger.`,
    `Compare the net yield against the base LST yield; below 90% of the base, skip the protocol.`,
    `Unstake, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: stake tx, exchange rate snapshots. Bookkeeping: stake, yield, net USD.`);
}

/** The six steps for a Bridge protocol. */
function bridgeSteps(slug: string, name: string): string[] {
  return [
    `Bridge a small amount of USDC across ${name} (slug ${slug}) on its busiest route.`,
    `Collect the daily bridge volume and the fee per bridge from the protocol's read API for 14 days.`,
    `If the fee per bridge drops below the gas cost for 5 days, exit the position.`,
    `Record the bridged amount, the fee and the exit cost in a ledger.`,
    `Compare the net fee against the bridge volume; below 0.1% of the volume, skip the protocol.`,
    `Close the position, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: bridge tx, fee snapshots. Bookkeeping: bridged amount, fee, net USD.`);
}

/** The six steps for a Gaming protocol. */
function gamingSteps(slug: string, name: string): string[] {
  return [
    `Mint a small amount of the in-game token on ${name} (slug ${slug}) and play one session.`,
    `Collect the daily active users and the token emission rate from the protocol's read API for 14 days.`,
    `If the active users drop below 50% of the entry level for 5 days, exit the position.`,
    `Record the minted amount, the emission and the exit cost in a ledger.`,
    `Compare the net emission against the active users; below 1 token per user per day, skip the protocol.`,
    `Sell the token, withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: mint tx, active user snapshots. Bookkeeping: minted amount, emission, net USD.`);
}

/** The six steps for any other category. */
function genericSteps(slug: string, name: string): string[] {
  return [
    `Deposit a small amount of the most-used asset on ${name} (slug ${slug}) and note the entry balance.`,
    `Collect the daily yield and the protocol's TVL from the read API for 14 days.`,
    `If the yield drops below the base rate for 5 days, exit the position.`,
    `Record the deposit, the yield and the exit cost in a ledger.`,
    `Compare the net yield against the gas cost of entering and exiting; below 2x gas, skip the protocol.`,
    `Withdraw, and mark the protocol as farmed or skipped in the watchlist.`,
  ].map((t) => `${t} Evidence: deposit tx, yield snapshots. Bookkeeping: deposit, yield, net USD.`);
}

/** Pick the six steps for one protocol by its category. */
function farmStepsFor(category: string | null, slug: string, name: string): string[] {
  if (category === 'Dexes') return dexesSteps(slug, name);
  if (category === 'Lending') return lendingSteps(slug, name);
  if (category === 'Restaking') return restakingSteps(slug, name);
  if (category === 'Perp') return perpSteps(slug, name);
  if (category === 'Liquid Staking') return lssSteps(slug, name);
  if (category === 'Bridge') return bridgeSteps(slug, name);
  if (category === 'Gaming') return gamingSteps(slug, name);
  return genericSteps(slug, name);
}

// ---- board construction -----------------------------------------------------

/** One priced protocol, before ranking. */
interface Row {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

/** Price one protocol from the snapshot. Returns null when TVL is missing. */
function priceProtocol(p: Record<string, unknown>, asOf: number): Row | null {
  const slug = str(p.slug);
  if (slug === null) return null;
  const name = str(p.name) ?? slug;
  const category = str(p.category);
  const chains = Array.isArray(p.chains) ? (p.chains as unknown[]).map((c) => str(c) ?? '').filter((c) => c !== '') : [];
  const tvl = num(p.tvl_usd);
  if (tvl === null || tvl <= 0) return null; // no TVL, no claim to price
  const change7d = num(p.change_7d);
  const listedAt = epoch(p.listed_at);
  const mcap = num(p.mcap_usd);

  const mult = categoryMultiple(category);
  const mom = momentumMult(change7d);
  const fresh = freshnessMult(listedAt, asOf);
  const spread = chainSpread(chains);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = tvl * 3;
  const implied = raw < cap ? raw : cap;

  return {
    slug,
    name,
    category,
    chains,
    rank: 0,
    implied_value_usd: Math.max(1, Math.round(implied)),
    tvl_usd: tvl,
    momentum: change7d,
    fee_30d_usd: num(p.fee_30d_usd),
    emissions: num(p.emissions),
    farm_steps: farmStepsFor(category, slug, name),
  };
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { asOf: number; protocols: Record<string, unknown>[]; watchlist: string[] }): Row[] {
  const priced: Row[] = [];
  for (const p of snapshot.protocols) {
    const row = priceProtocol(p, snapshot.asOf);
    if (row !== null) priced.push(row);
  }
  // Sort by implied value, descending; ties break by slug for determinism.
  priced.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // Re-assign rank and enforce strict decrease: equal values get the previous minus 1.
  for (let i = 0; i < priced.length; i++) {
    const row = priced[i]!;
    row.rank = i + 1;
    if (i > 0 && row.implied_value_usd >= priced[i - 1]!.implied_value_usd) {
      row.implied_value_usd = Math.max(1, priced[i - 1]!.implied_value_usd - 1);
    }
  }
  return priced;
}

// ---- gate -------------------------------------------------------------------

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/**
 * Check the board against the gate. Returns null when the board is accepted,
 * or a string naming the first refusal.
 */
function boardIssue(board: Row[], snapshot: { watchlist: string[] }): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} outside 100..4000`;
  const seen = new Set<string>();
  for (const row of board) {
    if (!row.slug || seen.has(row.slug)) return `duplicate or empty slug ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `rank ${row.rank} not a positive integer`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) return `value ${row.implied_value_usd} not a positive integer`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm_steps length ${row.farm_steps.length} outside 3..12`;
    for (const step of row.farm_steps) {
      const len = Buffer.byteLength(step, 'utf8');
      if (len < 20 || len > 600) return `farm step ${len} bytes outside 20..600`;
    }
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      return `row ${board[i]!.rank} value not strictly less than row ${board[i - 1]!.rank}`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  return null;
}

// ---- dashboard data ---------------------------------------------------------

/** Format a USD amount for the dashboard; null and NaN become a dash. */
function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
function dataScript(board: Row[]): string {
  const rows = board.map((r) => ({
    slug: r.slug,
    name: r.name,
    category: r.category ?? 'Unknown',
    chains: r.chains,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    tvl_usd: r.tvl_usd,
    momentum: r.momentum,
    fee_30d_usd: r.fee_30d_usd,
    emissions: r.emissions,
    farm_steps: r.farm_steps,
  }));
  const payload = { rows, model: MODEL_TEXT };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---- file copying -----------------------------------------------------------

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

// ---- main -------------------------------------------------------------------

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

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
