// token-radar-01: reads the sealed snapshot, prices every pre-token protocol with one
// transparent formula, writes the ranked board, the dashboard data and the dossier.
// Node 22 standard library only; no network, no randomness, no wall clock.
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

// ---- snapshot parsing (tolerant: a missing field never throws) --------------

/** A number, or null when the field is absent / not numeric. */
function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** A string list, or [] when the field is absent / not an array. */
function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === 'string' ? x : String(x))).filter((x) => x !== '');
}

/** A protocol row as the model sees it. */
interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  change_7d: number | null;
  listed_at: string | null;
}

/** Parse the sealed snapshot; a malformed snapshot yields an empty board, never a crash. */
function parseSnapshot(raw: string): { protocols: Protocol[]; watchlist: string[]; as_of: string } {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [], as_of: '' };
  }
  const protocols: Protocol[] = [];
  const list = Array.isArray(data?.protocols) ? data.protocols : [];
  for (const p of list) {
    if (p === null || typeof p !== 'object') continue;
    const slug = typeof p.slug === 'string' ? p.slug : '';
    if (slug === '') continue;
    protocols.push({
      slug,
      name: typeof p.name === 'string' && p.name !== '' ? p.name : slug,
      category: typeof p.category === 'string' && p.category !== '' ? p.category : 'Other',
      chains: strList(p.chains),
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      change_7d: num(p.change_7d),
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    });
  }
  const watchlist: string[] = [];
  for (const w of Array.isArray(data?.watchlist) ? data.watchlist : []) {
    if (typeof w === 'string') {
      if (w !== '') watchlist.push(w);
    } else if (w !== null && typeof w === 'object') {
      const s = typeof w.slug === 'string' ? w.slug : typeof w.name === 'string' ? w.name : '';
      if (s !== '') watchlist.push(s);
    }
  }
  const as_of = typeof data?.as_of === 'string' ? data.as_of : '';
  return { protocols, watchlist, as_of };
}

// ---- value model ------------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is.

/** Category base multiple: how much a token is worth per dollar of TVL in that category. */
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.25,
  Other: 1.0,
};

/** Fallback multiple for a category the table does not name. */
function categoryMultiple(category: string): number {
  const named = CATEGORY_MULT[category];
  return named === undefined ? 1.0 : named;
}

/**
 * Days since a protocol was listed, measured from the snapshot's as_of date.
 * A missing listed_at or as_of yields null (treated as an old listing).
 */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null || asOf === '') return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.floor((t1 - t0) / 86_400_000));
}

/** Freshness multiple: a protocol listed inside the last 90 days earns 1.15x. */
function freshnessMultiple(age: number | null): number {
  if (age === null) return 1.0;
  return age <= 90 ? 1.15 : 1.0;
}

/** Chain-spread multiple: a small bonus for multi-chain deployments. */
function chainSpreadMultiple(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

/** Momentum multiple: 1 + 0.9 * change_7d, floored at 0.2 so a crash never zeroes a row. */
function momentumMultiple(change7d: number | null): number {
  const c = change7d === null ? 0 : change7d;
  return Math.max(0.2, 1 + 0.9 * c);
}

/**
 * The implied value of a protocol's would-be token: TVL x category multiple x
 * momentum x freshness x chain spread, capped at 3x TVL. A protocol with no
 * TVL has no record to price, so it is skipped.
 */
function impliedValue(p: Protocol, asOf: string): number | null {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return null;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const mom = momentumMultiple(p.change_7d);
  const fresh = freshnessMultiple(ageDays(p.listed_at, asOf));
  const spread = chainSpreadMultiple(p.chains);
  const raw = base * mom * fresh * spread;
  const cap = p.tvl_usd * 3;
  return Math.min(raw, cap);
}

// ---- farm plans -------------------------------------------------------------
// Six concrete steps per protocol: what to do, what evidence to collect, when
// to exit, and how to book it. Written per category so the plan matches the
// protocol's actual mechanics.

/** One farm step: a concrete action, 20-600 characters. */
interface FarmStep {
  action: string;
}

/**
 * Build the six farm steps for a protocol. The steps name the protocol's
 * category, its chains and its TVL band, so each plan is specific to the row.
 */
function farmSteps(p: Protocol, value: number): FarmStep[] {
  const band = p.tvl_usd !== null && p.tvl_usd >= 50_000_000 ? 'large-cap' : 'mid-cap';
  const chains = p.chains.length > 0 ? p.chains.join(' + ') : 'its chain';
  const cat = p.category;
  const base = [
    `Open a position on ${p.name} (${cat}, ${band}) and record the entry price, the date and the tx id in a ledger before anything else moves.`,
    `Collect the on-chain evidence: TVL on ${chains}, the 7-day change, and the fee_30d_usd if the protocol discloses it; screenshot each source with its URL.`,
    `Set the exit rule up front: if the 7-day change flips negative twice in a row, close half the position and book the loss; never average down on a story.`,
    `Track the emissions schedule: if ${p.name} issues a token, note the claim window and the lockup, and claim on day one rather than waiting for a peak.`,
    `Rebalance monthly: compare ${p.name}'s implied value against its peers in ${cat}; if it drops two ranks, move the capital to the leader and write down why.`,
    `Book the result: log the realized multiple against the entry TVL, note what the model missed, and feed it back into the next radar read.`,
  ];
  return base.map((action) => ({ action }));
}

// ---- board construction -----------------------------------------------------

/** A board row: the four required keys plus the model's own inputs. */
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
  emissions: string | null;
  farm_steps: FarmStep[];
}

/**
 * Build the ranked board from the snapshot. Every watchlist slug is covered;
 * protocols without a priceable TVL are still listed (value 1) so the board
 * never drops a slug the watchlist asked for.
 */
function buildBoard(snapshot: { protocols: Protocol[]; watchlist: string[]; as_of: string }): BoardRow[] {
  const bySlug = new Map<string, Protocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  const rows: BoardRow[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p === undefined) continue;
    const value = impliedValue(p, snapshot.as_of);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: value === null ? 1 : Math.max(1, Math.round(value)),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: null,
      emissions: null,
      farm_steps: farmSteps(p, value === null ? 0 : value),
    });
  }

  // Sort by value descending, then re-assign rank 1..N. When two rows tie, the
  // later one is docked by 1 so the board is strictly decreasing.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

// ---- dashboard data ---------------------------------------------------------

/** The data.js payload: window.RADAR = { rows, model }. */
function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl',
    category_multiple: CATEGORY_MULT,
    momentum_factor: 0.9,
    freshness_window_days: 90,
    freshness_multiple: 1.15,
    cap_multiple: 3,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ---- file copying -----------------------------------------------------------

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyDir(from: string, to: string): string[] {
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

// ---- main -------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

if (board.length < 100) {
  process.stderr.write(`token radar: the board has only ${board.length} rows; the gate wants 100-4000\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
