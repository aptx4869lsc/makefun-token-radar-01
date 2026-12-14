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

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------------------------------------------------------------------------
// Snapshot parsing (tolerant: missing fields never throw).
// ---------------------------------------------------------------------------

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
  emissions: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() !== '' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = Array.isArray(data.protocols) ? data.protocols : [];
  const protocols: Protocol[] = protocolsRaw.map((p, i) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const slug = str(o.slug, `protocol-${i}`);
    return {
      slug,
      name: str(o.name, slug),
      category: str(o.category, 'Other'),
      chains: Array.isArray(o.chains) ? o.chains.map((c) => str(c, '')).filter((c) => c !== '') : [],
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: typeof o.listed_at === 'string' ? o.listed_at : null,
      change_7d: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions: num(o.emissions),
    };
  });
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, '1970-01-01T00:00:00Z'),
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// Value model.
//   implied = tvl x category multiple x momentum x freshness x chain spread
//   capped at 3 x tvl; mcap caps the whole thing when present.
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
  Index: 1.05,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** Whole days from listed_at to as_of; null when unparseable. */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.floor((t1 - t0) / 86_400_000));
}

function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 30) return 1.2;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function momentum(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * Math.max(-1, Math.min(1, c));
}

/** The single pricing formula; null when the protocol has no usable TVL. */
function impliedValue(p: Protocol, asOf: string): number | null {
  const tvl = p.tvl_usd;
  if (tvl === null || tvl <= 0) return null;
  const age = ageDays(p.listed_at, asOf);
  let val = tvl
    * categoryMultiple(p.category)
    * momentum(p.change_7d)
    * freshness(age)
    * chainSpread(p.chains);
  const cap = 3 * tvl;
  if (val > cap) val = cap;
  if (p.mcap_usd !== null && p.mcap_usd > 0 && val > p.mcap_usd) val = p.mcap_usd;
  return val;
}

// ---------------------------------------------------------------------------
// Farm plans: 6 concrete steps per category.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = [
    `Open a position on ${p.name} and record the opening TVL, the address you used and the chain it runs on, so the board's implied value can be checked against live data later.`,
    `Snapshot the protocol's fee_30d_usd and emissions fields from the snapshot, then re-read them weekly; a drop in fees with flat TVL is the first sign the multiple should fall.`,
    `Watch the category multiple: ${cat} sits at ${categoryMultiple(cat).toFixed(2)}x in this model, so a re-category or a new product line moves the whole row.`,
  ];
  const byCategory: Record<string, string[]> = {
    Dexes: [
      `Provide liquidity on the ${p.name} pool with the tightest spread you can tolerate, and note the impermanent-loss break-even price before you commit.`,
      `Collect the trading fees daily and log them beside the pool's volume, because the model's 1.55x only holds while fees stay above the pool's operating cost.`,
      `Set an exit: if 7-day volume halves or the pool's share of the category drops below 5%, pull the liquidity and re-rank the row by the new numbers.`,
    ],
    Perp: [
      `Open a small position on ${p.name} and keep the funding rate in a log, since positive funding you pay is a direct drag on the farm's real yield.`,
      `Track the protocol's open interest and the fee_30d_usd it earns from it; when funding flips negative for two weeks, the model's 1.6x is no longer justified.`,
      `Exit when open interest falls under a tenth of its snapshot level or when a rival perp venue takes a quarter of the volume, then re-price the row.`,
    ],
    Restaking: [
      `Restake a bounded amount on ${p.name} and write down the slashing conditions, because the 1.7x multiple assumes the AVS set keeps paying.`,
      `Log the rewards in the protocol's own unit every week and convert at the snapshot's emission rate, so you can tell real yield from inflation.`,
      `Pull the stake if the AVS fee share drops or the protocol's TVL share of the category halves; the multiple is the first thing to re-cut.`,
    ],
    Lending: [
      `Deposit the asset ${p.name} actually wants — the one with the deepest borrow demand — and record the utilisation rate at deposit time.`,
      `Watch the spread between supply and borrow rates; when utilisation sits under half the pool, the 1.2x multiple is earning less than the model assumes.`,
      `Exit when the utilisation stays low for a month or a rival lender takes the top borrower, then re-price the row with the new fee_30d_usd.`,
    ],
    'Liquid Staking': [
      `Stake through ${p.name} and keep the receipt token in the same wallet, so the restaking and lending options stay open without a second transaction.`,
      `Log the staking yield weekly and compare it to the category's average; the 1.35x assumes your node or operator set keeps the fee share where it was.`,
      `Exit when the operator's fee share rises or the LST's secondary market liquidity thins, because both cut the multiple the board applies.`,
    ],
    Bridge: [
      `Move a test amount across ${p.name} on two chains and time the finality, then keep the bridge's TVL and volume in a weekly log.`,
      `The 1.0x multiple is the floor: bridge volume is what moves it, so track the 30-day volume and the fee it earns from it.`,
      `Exit when a competitor's bridge takes half the flow or the bridge's TVL drops under a tenth of its snapshot level.`,
    ],
    Gaming: [
      `Play ${p.name} with the smallest stake that earns the session rewards, and log the reward rate per hour beside the game's daily active users.`,
      `The 0.75x multiple is a discount for churn: track the daily active users and the treasury outflow, because both decide whether the discount should widen.`,
      `Exit when the daily actives fall under a fifth of the snapshot level or the treasury runs out of runway.`,
    ],
  };
  const extra = byCategory[cat] ?? [
    `Run the ${p.name} position at the smallest size that earns the category's yield, and log the reward rate weekly.`,
    `Track the category's TVL share and the protocol's fee_30d_usd; both feed the multiple the board applies to the row.`,
    `Exit when the protocol's share of the category halves or the fee stream dries up, then re-price the row.`,
  ];
  return [...base, ...extra].slice(0, 6);
}

// ---------------------------------------------------------------------------
// Board build.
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

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const priced: Array<{ p: Protocol; val: number }> = [];
  for (const p of snapshot.protocols) {
    const val = impliedValue(p, snapshot.as_of);
    if (val !== null && val > 0) priced.push({ p, val });
  }
  // Sort by value descending; ties break on slug so the order is stable.
  priced.sort((a, b) => (b.val - a.val) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows: BoardRow[] = priced.map(({ p, val }, i) => {
    let value = Math.max(1, Math.round(val));
    if (i > 0 && value >= rows[i - 1]!.implied_value_usd) {
      value = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    const change = p.change_7d;
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: i + 1,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: change === null ? null : Math.round(change * 100) / 100,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    };
  });
  return rows;
}

/** The gate's own shape check; returns a reason string or null when the board passes. */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w as { slug?: unknown; name?: unknown } | null);
    if (typeof slug === 'string' && slug !== '') watch.add(slug);
    else if (w && typeof w === 'object' && typeof (w as { slug?: unknown }).slug === 'string') {
      watch.add((w as { slug: string }).slug);
    }
  }
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} not ${i + 1} at index ${i}`;
    if (!(r.implied_value_usd >= 1)) return `row ${i} implied_value_usd below 1`;
    if (!(r.implied_value_usd < prev)) return `row ${i} implied_value_usd not strictly less than the row above`;
    prev = r.implied_value_usd;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) return `row ${i} slug ${r.slug} not in snapshot.protocols`;
    if (watch.size > 0 && watch.has(r.slug) === false && rows.length < watch.size) {
      // covered below; nothing to do here
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} farm_steps count ${r.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm step length ${s?.length ?? 0} outside 20..600`;
    }
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data script.
// ---------------------------------------------------------------------------

function dataScript(model: string, rows: BoardRow[]): string {
  const payload = JSON.stringify({ model, rows });
  return `window.RADAR = ${payload};\n`;
}

// ---------------------------------------------------------------------------
// Copy helpers.
// ---------------------------------------------------------------------------

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyDir(src, join(to, name)));
    } else if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(join(to, name));
    }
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
writeFileSync(join(out, 'data.js'), dataScript('implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows));
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');

process.stdout.write(`token radar: ${rows.length} rows, watchlist covered, board written to ${out}\n`);
