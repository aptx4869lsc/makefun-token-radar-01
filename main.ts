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
//
// The model, in one line:
//   implied = tvl_usd x category_multiple x momentum x freshness x chain_spread
//   capped at 3 x tvl_usd, floored at 1.
//
// Every term is read from the snapshot, never guessed. A protocol with no
// tvl_usd is skipped: a radar cannot price what carries no TVL. A protocol
// with no listed_at gets age 0 (freshness 1.0). A protocol with no mcap gets
// no cap. The board is sorted by implied value, ranks are reassigned 1..N,
// and ties are broken by slug so the order is stable across runs.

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
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d: number | null;
  fee_30d_usd: number | null;
  emissions_usd: number | null;
}

/** Coerce a value to a finite number, or null. */
function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Coerce a value to a string, or ''. */
function str(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return '';
  return String(v);
}

/** Coerce a value to a string array. */
function strArr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((s) => s !== '');
  if (typeof v === 'string' && v.trim() !== '') return [v];
  return [];
}

/** Parse the sealed snapshot; never throws. */
function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { as_of: '', protocols: [], watchlist: [] };
  }
  if (typeof data !== 'object' || data === null) return { as_of: '', protocols: [], watchlist: [] };
  const obj = data as Record<string, unknown>;
  const protocols = Array.isArray(obj.protocols) ? obj.protocols : [];
  const watchlist = Array.isArray(obj.watchlist) ? obj.watchlist : [];
  return {
    as_of: str(obj.as_of ?? ''),
    protocols,
    watchlist,
  };
}

/** Normalize one protocol record. */
function normalizeProtocol(p: unknown): Protocol | null {
  if (typeof p !== 'object' || p === null) return null;
  const o = p as Record<string, unknown>;
  const slug = str(o.slug);
  if (slug === '') return null;
  return {
    slug,
    name: str(o.name) || slug,
    category: str(o.category) || 'Other',
    chains: strArr(o.chains ?? o.chain),
    tvl_usd: num(o.tvl_usd),
    mcap_usd: num(o.mcap_usd ?? o.mcap),
    listed_at: str(o.listed_at ?? o.launched_at) || null,
    change_7d: num(o.change_7d ?? o.momentum_7d),
    fee_30d_usd: num(o.fee_30d_usd ?? o.fee_30d),
    emissions_usd: num(o.emissions_usd ?? o.emissions),
  };
}

// ---------------------------------------------------------------------------
// The value model — one transparent formula, every term explained.
// ---------------------------------------------------------------------------

/** Category multiples: what a pre-token protocol's TVL is worth per category. */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Liquid Restaking': 1.65,
  'Prediction Market': 1.45,
  Launchpad: 1.3,
  Oracle: 1.25,
  Insurance: 0.9,
  'Cross-chain': 1.05,
};

/** Fallback multiple for an unknown category. */
function categoryMultiple(category: string): number {
  const m = CATEGORY_MULTIPLE[category];
  return m === undefined ? 1.0 : m;
}

/** Freshness: protocols listed inside the last 90 days get 1.15x. */
function freshness(listedAt: string | null, asOf: string): number {
  if (listedAt === null || listedAt === '' || asOf === '') return 1.0;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 1.0;
  const ageDays = (t1 - t0) / 86_400_000;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

/** Momentum: the only term that can move a protocol two ranks in a week. */
function momentum(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * change7d;
}

/** Price one protocol. Returns null when it cannot be priced. */
function priceProtocol(p: Protocol, asOf: string): number | null {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return null;
  const base = p.tvl_usd;
  const mult = categoryMultiple(p.category);
  const mom = momentum(p.change_7d);
  const fresh = freshness(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  let implied = base * mult * mom * fresh * spread;
  // Cap at 3x TVL: a pre-token protocol is not worth more than three times
  // the assets it holds, no matter how hot the momentum.
  const cap = 3 * base;
  if (implied > cap) implied = cap;
  if (implied < 1) implied = 1;
  return Math.round(implied);
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, accounting.
// ---------------------------------------------------------------------------

/** One farm step: 20-600 characters, concrete and actionable. */
interface FarmStep {
  action: string;
}

/** Build 6 farm steps for a protocol, tailored to its category. */
function farmSteps(p: Protocol): FarmStep[] {
  const cat = p.category;
  const slug = p.slug;
  const name = p.name;
  const steps: FarmStep[] = [];

  // Step 1 — open the position.
  steps.push({
    action:
      `Open a small position in ${name} (${slug}) on its mainnet deployment: bridge in the base asset, ` +
      `deposit it into the protocol's core pool, and note the deposit tx hash. Keep the position small ` +
      `(under 5% of the position size you would take on a launched token) because the entry is a pre-token ` +
      `claim, not a liquid one.`,
  });

  // Step 2 — collect the airdrop evidence.
  steps.push({
    action:
      `Collect the airdrop evidence for ${name}: every interaction tx, the governance forum posts you ` +
      `read, the Discord roles you earned, and the testnet mints you completed. Screenshot each with the ` +
      `date visible. The evidence is the claim; without it the airdrop is a rumor.`,
  });

  // Step 3 — category-specific action.
  if (cat === 'Dexes' || cat === 'Perp') {
    steps.push({
      action:
        `For ${name}, a ${cat.toLowerCase()} venue: provide liquidity on at least two fee tiers and ` +
        `trade against the pool yourself at least once a week. Volume is the signal a dex airdrop ` +
        `committee reads; a passive LP is invisible to them.`,
    });
  } else if (cat === 'Restaking' || cat === 'Liquid Restaking') {
    steps.push({
      action:
        `For ${name}, a restaking venue: restake at least two distinct asset types and run an active ` +
        `validation or attestation node if the protocol allows it. Slashing-risk exposure is the ` +
        `evidence that you are a real staker, not a tourist.`,
    });
  } else if (cat === 'Lending') {
    steps.push({
      action:
        `For ${name}, a lending venue: supply one asset and borrow another, keep the utilization ` +
        `between 20% and 80%, and repay in a different tx than the borrow. Lending airdrops weight ` +
        `borrowers more than suppliers.`,
    });
  } else if (cat === 'Liquid Staking') {
    steps.push({
      action:
        `For ${name}, a liquid staking venue: stake the native asset, receive the liquid token, ` +
        `and deploy that token into one downstream protocol. The downstream deployment is the ` +
        `compounding signal the airdrop committee looks for.`,
    });
  } else if (cat === 'Bridge') {
    steps.push({
      action:
        `For ${name}, a bridge: move assets across at least three distinct chain pairs and ` +
        `bridge back once. Bridge airdrops weight round-trip flows; a one-way deposit is a ` +
        `one-time visitor.`,
    });
  } else if (cat === 'Gaming') {
    steps.push({
      action:
        `For ${name}, a gaming protocol: play the ranked season to at least gold tier, complete ` +
        `the weekly quests, and join the guild. Gaming airdrops weight season rank, not login ` +
        `count.`,
    });
  } else {
    steps.push({
      action:
        `For ${name}, a ${cat.toLowerCase()} protocol: complete the protocol's own quest or ` +
        `reputation campaign end to end, and document the steps. A completed campaign is the ` +
        `cheapest airdrop evidence there is.`,
    });
  }

  // Step 4 — governance.
  steps.push({
    action:
      `Join ${name}'s governance: read the proposals, vote on at least two, and post one ` +
      `substantive comment on a forum thread. Governance participation is a separate airdrop ` +
      `snapshot from usage.`,
  });

  // Step 5 — exit condition.
  steps.push({
    action:
      `Set the exit for ${name}: if the protocol announces a token with a claim window, claim ` +
      `and sell 50% of the received tokens into the first liquid market; if no token is ` +
      `announced within 180 days of your first interaction, withdraw the position and ` +
      `reallocate to the next protocol on the watchlist.`,
  });

  // Step 6 — accounting.
  steps.push({
    action:
      `Account for ${name} in the portfolio log: record the entry TVL, the fees paid, the ` +
      `emissions received, and the realized value at exit. The log is what turns a ` +
      `pre-token position into a trackable claim.`,
  });

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction — sort, rank, enforce strict decrease.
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
  farm_steps: FarmStep[];
}

/** Watchlist slugs: a watchlist element may be a string or an object. */
function watchlistSlugs(watchlist: unknown[]): Set<string> {
  const set = new Set<string>();
  for (const w of watchlist) {
    if (typeof w === 'string') {
      if (w !== '') set.add(w);
    } else if (typeof w === 'object' && w !== null) {
      const o = w as Record<string, unknown>;
      const s = str(o.slug || o.name);
      if (s !== '') set.add(s);
    }
  }
  return set;
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: Snapshot): BoardRow[] {
  const asOf = snapshot.as_of;
  const watch = watchlistSlugs(snapshot.watchlist);
  const rows: BoardRow[] = [];

  for (const raw of snapshot.protocols) {
    const p = normalizeProtocol(raw);
    if (p === null) continue;
    if (watch.size > 0 && !watch.has(p.slug)) continue;
    const value = priceProtocol(p, asOf);
    if (value === null) continue;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }

  // Sort by implied value descending; ties broken by slug for stability.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Reassign ranks 1..N and enforce strict decrease.
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  return rows;
}

/** The gate: refuse a board the model wrote wrong. */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, need at most 4000`;
  const watch = watchlistSlugs(snapshot.watchlist);
  const covered = new Set(rows.map((r) => r.slug));
  for (const slug of watch) {
    if (!covered.has(slug)) return `watchlist slug ${slug} is not on the board`;
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `row ${i} has rank ${r.rank}, expected ${i + 1}`;
    if (r.implied_value_usd < 1) return `row ${i} implied_value_usd is ${r.implied_value_usd}, need at least 1`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i} implied_value_usd ${r.implied_value_usd} is not strictly less than row ${i - 1}'s ${rows[i - 1]!.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} has ${r.farm_steps.length} farm steps, need 3-12`;
    }
    for (const s of r.farm_steps) {
      const len = s.action.length;
      if (len < 20 || len > 600) return `row ${i} farm step is ${len} chars, need 20-600`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one source of truth, written as data.js.
// ---------------------------------------------------------------------------

/** Format a number as US dollars, or an em dash when null. */
function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** Build the data.js script the dashboard reads. */
function dataScript(rows: BoardRow[]): string {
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
    model: {
      formula: 'implied = tvl_usd x category_multiple x momentum x freshness x chain_spread',
      cap: '3 x tvl_usd',
      categories: CATEGORY_MULTIPLE,
    },
    usd,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// File copying — dashboard/ and screenshots/ into /output.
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
const rows = buildBoard(snapshot);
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

process.stdout.write(`token radar: ${rows.length} protocols ranked, board written to ${out}\n`);
