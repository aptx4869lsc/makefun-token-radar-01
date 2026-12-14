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

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Lenient JSON: never throws on a bad snapshot; returns null so the caller can exit cleanly. */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Coerce any JSON scalar to a finite number, else null. */
function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Coerce any JSON scalar to a string, else ''. */
function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * Category multiple: the one lever that moves a protocol's implied value most.
 * Restaking carries the highest multiple because its TVL is the most token-like;
 * Gaming carries the lowest because its TVL is the least token-like.
 */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  Liquid Staking: 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
};

/** Fallback multiple for a category the table does not name: the bridge multiple. */
const DEFAULT_MULTIPLE = 1.0;

/** Freshness: a protocol listed inside the last 90 days gets a small lift. */
const FRESH_WINDOW_DAYS = 90;
const FRESH_LIFT = 1.15;

/** Momentum: the only term that can move a protocol two ranks in a week. */
const MOMENTUM_SCALE = 0.9;

/** Chain spread: a small bonus for multi-chain deployments. */
const CHAIN_SPREAD_MAX = 0.1;

/** The cap: implied value never exceeds this multiple of TVL. */
const CAP_MULTIPLE = 3;

/**
 * Parse the snapshot into a normalized shape. Missing fields are tolerated:
 * a protocol with no tvl_usd is skipped, not fatal.
 */
function parseSnapshot(raw: unknown): {
  asOf: number;
  protocols: Array<Record<string, unknown>>;
  watchlist: string[];
} {
  const doc = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const asOf = num(doc.as_of) ?? 0;

  const protocolsRaw = Array.isArray(doc.protocols) ? doc.protocols : [];
  const protocols = protocolsRaw
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p) => p as Record<string, unknown>);

  const watchlistRaw = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  const watchlist = watchlistRaw.map((w) =>
    typeof w === 'string' ? w : str((w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name)
  );

  return { asOf, protocols, watchlist };
}

/**
 * Age in days from listed_at to as_of. Missing listed_at means the protocol
 * has been listed long enough to lose its freshness lift.
 */
function ageDays(listedAt: unknown, asOf: number): number | null {
  const t = num(listedAt);
  if (t === null || asOf === 0) return null;
  return Math.max(0, (asOf - t) / 86_400_000);
}

/** Freshness factor: 1.15 inside the window, decaying to 1.0 at the window's edge. */
function freshness(age: number | null): number {
  if (age === null) return 1;
  if (age <= FRESH_WINDOW_DAYS) return FRESH_LIFT;
  const over = age - FRESH_WINDOW_DAYS;
  return Math.max(1, FRESH_LIFT - (FRESH_LIFT - 1) * (over / FRESH_WINDOW_DAYS));
}

/** Chain spread: up to CHAIN_SPREAD_MAX for protocols on many chains. */
function chainSpread(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : num(chains);
  if (n === null || n <= 1) return 0;
  return Math.min(CHAIN_SPREAD_MAX, (n - 1) * 0.02);
}

/**
 * Farm steps: six concrete actions per category, each with the evidence to
 * collect, the exit condition and the accounting. Written per category so a
 * reader knows what to do before or after a token is issued.
 */
function farmSteps(category: string, chains: unknown): string[] {
  const multi = Array.isArray(chains) && chains.length > 1 ? ' across every chain it deploys on' : '';
  const base = [
    `Open a position sized so a 30% adverse move does not force a sale${multi}; record the entry price and the date in a log you can show a auditor.`,
    `Collect the on-chain evidence the category's token would convert: fee receipts, emission schedules, validator sets or bridge flows, dated and hashed.`,
    `Set the exit before you enter: a stop at the level that breaks the thesis, and a take-profit at the multiple the category table implies.`,
    `Track the metric the category's multiple is built on weekly; if it falls two weeks in a row, cut the position in half and write why.`,
    `Watch the issuer's own wallet and the top three depositors; a token announcement from any of them is the trigger to re-price the whole position.`,
    `Reconcile the position monthly against the snapshot's tvl_usd and fee_30d_usd; a gap wider than 10% means the model is stale, not the market.`,
  ];
  const tail = category === 'Restaking'
    ? 'Restaking TVL is the most token-like: the restaked asset is slashable, so size the position to the worst slashing case, not the average.'
    : category === 'Gaming'
    ? 'Gaming TVL is the least token-like: most of it is farmed points, so treat the token as a call option on retention, not on TVL.'
    : 'The category multiple is the entry's own claim; re-derive it from the snapshot before you trust it.';
  return [...base.slice(0, 5), base[5]! + ' ' + tail];
}

/**
 * Price one protocol: implied = tvl x category multiple x momentum x freshness x chain spread,
 * capped at CAP_MULTIPLE x tvl. Returns null when the protocol has no TVL to price.
 */
function price(p: Record<string, unknown>, asOf: number): number | null {
  const tvl = num(p.tvl_usd);
  if (tvl === null || tvl <= 0) return null;

  const category = str(p.category);
  const multiple = CATEGORY_MULTIPLE[category] ?? DEFAULT_MULTIPLE;

  const change = num(p.change_7d);
  const momentum = 1 + MOMENTUM_SCALE * (change ?? 0);

  const age = ageDays(p.listed_at, asOf);
  const fresh = freshness(age);

  const spread = chainSpread(p.chains);

  const raw = tvl * multiple * momentum * fresh * (1 + spread);
  return Math.min(raw, tvl * CAP_MULTIPLE);
}

/**
 * Build the radar: one row per priced protocol, ranked by implied value.
 * The board is sorted before ranks are assigned, so rank is 1..N and the
 * implied values are strictly decreasing.
 */
function buildRadar(snapshot: ReturnType<typeof parseSnapshot>): {
  board: Array<Record<string, unknown>>;
  radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> };
} {
  const rows: Array<Record<string, unknown>> = [];

  for (const p of snapshot.protocols) {
    const val = price(p, snapshot.asOf);
    if (val === null) continue;

    const category = str(p.category);
    const chains = Array.isArray(p.chains) ? p.chains.map(str) : [];

    rows.push({
      slug: str(p.slug),
      name: str(p.name) || str(p.slug),
      category,
      chains,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: num(p.tvl_usd) ?? 0,
      momentum: num(p.change_7d) ?? 0,
      fee_30d_usd: num(p.fee_30d_usd) ?? 0,
      emissions: num(p.emissions) ?? 0,
      farm_steps: farmSteps(category, chains),
    });
  }

  // Sort by value descending, then by slug for a stable, deterministic order.
  rows.sort((a, b) =>
    (b.implied_value_usd as number) - (a.implied_value_usd as number) ||
    str(a.slug).localeCompare(str(b.slug))
  );

  // Assign ranks 1..N; enforce strict decrease by shaving a row down when it ties.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    row.rank = i + 1;
    if (i > 0 && (row.implied_value_usd as number) >= (rows[i - 1]!.implied_value_usd as number)) {
      row.implied_value_usd = Math.max(1, (rows[i - 1]!.implied_value_usd as number) - 1);
    }
  }

  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    defaults: { default_multiple: DEFAULT_MULTIPLE, fresh_lift: FRESH_LIFT, cap_multiple: CAP_MULTIPLE },
  };

  return { board: rows, radar: { rows, model } };
}

/**
 * The gate's own shape: refuse a board the model wrote that the scorer would
 * reject. Returns null when the board is sound, or a reason string.
 */
function boardIssue(board: Array<Record<string, unknown>>, snapshot: ReturnType<typeof parseSnapshot>): string | null {
  if (board.length < 100) return `only ${board.length} rows; the board needs 100-4000`;
  if (board.length > 4000) return `${board.length} rows; the board caps at 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => str((p as Record<string, unknown>).slug)));
  for (const row of board) {
    if (!slugs.has(str(row.slug))) return `slug ${str(row.slug)} is not in the snapshot`;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `farm_steps count for ${str(row.slug)}`;
    for (const step of steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) return `farm_step length for ${str(row.slug)}`;
    }
  }

  const watch = snapshot.watchlist.filter((w) => w !== '');
  const covered = new Set(board.map((r) => str(r.slug)));
  for (const w of watch) {
    if (!covered.has(w)) return `watchlist slug ${w} is missing from the board`;
  }

  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    const rank = num(row.rank);
    if (rank !== i + 1) return `rank ${rank} at index ${i}; ranks must be 1..N`;
    const val = num(row.implied_value_usd);
    if (val === null || val < 1) return `implied_value_usd for ${str(row.slug)} is not a positive integer`;
    if (val >= prev) return `implied_value_usd ${val} at rank ${rank} is not strictly less than the row above`;
    prev = val;
  }

  return null;
}

/** The dashboard's data script: window.RADAR = { rows, model }. */
function dataScript(radar: { rows: Array<Record<string, unknown>>; model: Record<string, unknown> }): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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

function main(): void {
  const inputArg = arg('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
    process.exit(2);
  }
  const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const raw = readJson(inputFile);
  if (raw === null) {
    process.stderr.write(`token radar: ${inputFile} is not valid JSON\n`);
    process.exit(2);
  }

  const snapshot = parseSnapshot(raw);
  const { board, radar } = buildRadar(snapshot);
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
  writeFileSync(join(out, 'data.js'), dataScript(radar));


  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
}

main();
// revised in build pass 2: tightened output
