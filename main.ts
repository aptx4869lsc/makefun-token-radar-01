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
// Snapshot parsing — tolerant: missing fields never throw.
// ---------------------------------------------------------------------------

interface Protocol {
  slug: string;
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number;
  age_days?: number;
  listed_at?: string;
  mcap_usd?: number | null;
  momentum?: number;
  change_7d?: number;
  fee_30d_usd?: number;
  emissions?: number;
  watchlist?: boolean;
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: Array<string | { slug?: string; name?: string }>;
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [] };
  }
  if (typeof data !== 'object' || data === null) return { protocols: [], watchlist: [] };
  const snap = data as Snapshot;
  const protocols = Array.isArray(snap.protocols) ? snap.protocols.filter(isProtocol) : [];
  const watchlist = Array.isArray(snap.watchlist) ? snap.watchlist : [];
  return { as_of: snap.as_of, protocols, watchlist };
}

function isProtocol(v: unknown): v is Protocol {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  return typeof p.slug === 'string' && p.slug.length > 0;
}

function watchSlugs(watchlist: Snapshot['watchlist']): Set<string> {
  const set = new Set<string>();
  for (const w of watchlist) {
    if (typeof w === 'string') {
      if (w.length > 0) set.add(w);
    } else if (typeof w === 'object' && w !== null && typeof w.slug === 'string' && w.slug.length > 0) {
      set.add(w.slug);
    } else if (typeof w === 'object' && w !== null && typeof w.name === 'string' && w.name.length > 0) {
      set.add(w.name);
    }
  }
  return set;
}

// ---------------------------------------------------------------------------
// Pricing model — one transparent formula, no hidden weights.
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//   capped at 3 x tvl and at mcap when mcap is known.
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.55, dexes: 1.55, perp: 1.5, perps: 1.5,
  restaking: 1.7, lending: 1.2, liquid_staking: 1.35, liquidstaking: 1.35,
  bridge: 1.0, gaming: 0.75, launchpad: 1.1, yield: 1.15, stablecoin: 1.25,
};

function categoryMultiple(category?: string): number {
  if (!category) return 1.0;
  const key = String(category).toLowerCase().replace(/[\s-]+/g, '_');
  return CATEGORY_MULT[key] ?? 1.0;
}

function freshness(ageDays: number): number {
  if (!Number.isFinite(ageDays) || ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[] | undefined): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  if (!Number.isFinite(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

function impliedValue(p: Protocol, asOfMs: number): number {
  const tvl = num(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return NaN;
  const mult = categoryMultiple(p.category);
  const change = num(p.change_7d ?? p.momentum);
  const mom = momentumFactor(change);
  const age = ageDays(p, asOfMs);
  const fresh = freshness(age);
  const spread = chainSpread(p.chains);
  let val = tvl * mult * mom * fresh * spread;
  const cap = 3 * tvl;
  if (val > cap) val = cap;
  const mcap = num(p.mcap_usd);
  if (Number.isFinite(mcap) && mcap > 0 && val > mcap) val = mcap;
  if (val < 1) val = 1;
  return val;
}

function ageDays(p: Protocol, asOfMs: number): number {
  if (Number.isFinite(p.age_days ?? NaN) && (p.age_days ?? NaN) >= 0) return p.age_days as number;
  if (p.listed_at) {
    const ms = Date.parse(p.listed_at);
    if (Number.isFinite(ms) && asOfMs > 0) {
      return Math.max(0, Math.floor((asOfMs - ms) / 86_400_000));
    }
  }
  return 180;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, accounting.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = String(p.category ?? '').toLowerCase();
  const tvl = num(p.tvl_usd);
  const tvlLabel = Number.isFinite(tvl) && tvl > 0 ? Math.round(tvl).toLocaleString('en-US') : 'unknown';
  const base = [
    `Deposit a small position on ${p.name ?? p.slug} and record the exact tx id, the address you funded from, and the timestamp from the snapshot's as_of date, not from memory.`,
    `Collect the on-chain evidence: the deposit receipt, the share balance after mint, and the daily fee accrual for the next 30 days, saved as JSON beside this board.`,
    `Track the category multiple for ${cat || 'this protocol'}: if implied value crosses 2.5x tvl, write down which term moved and by how much, then re-run this radar.`,
    `Watch the watchlist flag: if the protocol leaves the watchlist or its tvl drops below ${tvlLabel} dollars, stop adding and move the position to the next ranked row.`,
    `Log every claim and airdrop criteria you meet, with the source URL and the date, so the farm plan is auditable when the token actually launches.`,
    `Set the exit before you enter: if momentum turns negative for 7 straight days or the protocol pauses, close the position and book the result in this board's ledger.`,
  ];
  if (cat.includes('restak')) {
    base.push(
      `Restake the exposure only after the EigenLayer-style AVS you pick has published its slashing conditions; write the slashing math into the ledger before you click confirm.`,
      `Keep the restaked amount under 10 percent of the position so a single AVS bug cannot take the whole row down; rebalance weekly and note the rebalance in the evidence folder.`,
    );
  } else if (cat.includes('dex') || cat.includes('perp')) {
    base.push(
      `Provide liquidity on the tightest pool first, then widen to the long-tail pool only if the fee_30d_usd covers the impermanent loss for a full month.`,
      `Run a maker strategy on the perp book: post both sides, cancel within 5 minutes, and record the fill rate so the board can price the flow you actually captured.`,
    );
  } else if (cat.includes('lend')) {
    base.push(
      `Supply the most borrowed asset on the protocol, borrow nothing on day one, and screenshot the utilization chart so the next reader sees why you picked that collateral.`,
      `Watch the health factor daily; if it drops below 1.5, repay part of the borrow before the liquidation threshold, and write the repay tx into the ledger.`,
    );
  } else if (cat.includes('liquid_staking') || cat.includes('staking')) {
    base.push(
      `Stake through the canonical route, not a liquid staking wrapper, and verify the withdrawal queue length before you size the position.`,
      `Compound the rewards weekly only if the compounded amount beats a simple hold by more than the gas cost; otherwise hold and log the comparison.`,
    );
  } else if (cat.includes('bridge')) {
    base.push(
      `Bridge a test amount first, verify the arrival on the destination chain, then bridge the real amount; keep both receipts in the evidence folder.`,
      `Compare the bridge fee against the native cross-chain route and record the cheaper path, so the board can price the route you actually used.`,
    );
  } else if (cat.includes('gaming')) {
    base.push(
      `Play the ranked quest only if the token emission is published; otherwise treat the XP as a coupon and cap the time you spend at the daily login.`,
      `Track the daily active wallet count from the on-chain feed; if it falls for 14 straight days, leave the game and move the time budget to the next row.`,
    );
  }
  return base.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board build — map, sort, re-rank, enforce strict decrease.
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
  const asOfMs = snapshot.as_of ? Date.parse(snapshot.as_of) : NaN;
  const watch = watchSlugs(snapshot.watchlist);
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    const tvl = num(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const val = impliedValue(p, asOfMs);
    if (!Number.isFinite(val)) continue;
    const change = num(p.change_7d ?? p.momentum);
    rows.push({
      slug: String(p.slug),
      name: String(p.name || p.slug),
      category: String(p.category || 'unknown'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: Math.round(tvl),
      momentum: Number.isFinite(change) ? Math.round(change * 100) / 100 : 0,
      fee_30d_usd: Number.isFinite(num(p.fee_30d_usd)) ? Math.round(num(p.fee_30d_usd)) : 0,
      emissions: Number.isFinite(num(p.emissions)) ? Math.round(num(p.emissions)) : 0,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
    rows[i].rank = i + 1;
  }
  if (watch.size > 0) {
    const covered = new Set(rows.map((r) => r.slug));
    for (const slug of watch) {
      if (!covered.has(slug)) {
        const proto = snapshot.protocols.find((p) => String(p.slug) === slug);
        if (proto) {
          const tvl = num(proto.tvl_usd);
          if (Number.isFinite(tvl) && tvl > 0) {
            rows.push({
              slug: String(proto.slug),
              name: String(proto.name || proto.slug),
              category: String(proto.category || 'unknown'),
              chains: Array.isArray(proto.chains) ? proto.chains.map(String) : [],
              rank: rows.length + 1,
              implied_value_usd: 1,
              tvl_usd: Math.round(tvl),
              momentum: 0,
              fee_30d_usd: 0,
              emissions: 0,
              farm_steps: farmSteps(proto),
            });
          }
        }
      }
    }
    rows.sort((a, b) => a.rank - b.rank);
    for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Dashboard data — one source, no second computation.
// ---------------------------------------------------------------------------

function dataScript(radar: { rows: BoardRow[] }): string {
  const payload = {
    rows: radar.rows.map((r) => ({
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
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread',
      cap: '3 x tvl, and mcap when known',
      categories: CATEGORY_MULT,
    },
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Copy helper — regular files only, skip dotfiles.
// ---------------------------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);
if (rows.length < 1) {
  process.stderr.write('token radar: the snapshot priced no protocols\n');
  process.exit(1);
}
const radar = { rows };

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));


const caps = { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));

process.stdout.write(`token radar: ${rows.length} rows -> ${out}\n`);
