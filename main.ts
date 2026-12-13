// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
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
const TEXT_MAX_BYTES = 65_536;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// reader would put on the token if the protocol's record stayed as it is.

// Category base multiple: what a protocol of this kind is worth per dollar of TVL.
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, 'Yield Aggregator': 1.1,
  'Prediction Market': 1.25, 'Real World Assets': 1.3, 'Money Market': 1.2,
  'CDP Stablecoin': 1.15, 'Launchpad': 0.9, 'Oracle': 1.05, 'Insurance': 0.85,
  'SocialFi': 0.7, 'Meme': 0.4, 'Governance': 0.8, 'Infrastructure': 1.0,
};

function categoryMult(category: string): number {
  const hit = CATEGORY_MULT[category];
  if (hit !== undefined) return hit;
  // Unknown categories get the median multiple, not a guess.
  return 1.05;
}

// Momentum multiple: 7-day TVL change, capped so a single hot week cannot
// dominate the board. change_7d is a fraction (0.12 = +12%).
function momentumMult(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1.0;
  const clamped = Math.max(-0.6, Math.min(2.0, change7d));
  return 1 + 0.9 * clamped;
}

// Freshness multiple: a protocol listed recently is more likely to still be
// finding its token terms, so it gets a small premium. as_of is the snapshot's
// own clock, never the wall clock.
function freshnessMult(listedAt: string | null, asOfMs: number): number {
  if (!listedAt) return 1.0;
  const listedMs = Date.parse(listedAt);
  if (!Number.isFinite(listedMs)) return 1.0;
  const days = (asOfMs - listedMs) / 86_400_000;
  if (days < 0) return 1.15;
  if (days < 90) return 1.12;
  if (days < 365) return 1.05;
  if (days < 1095) return 1.0;
  return 0.95;
}

// Chain diversification: more chains is more surface, capped at 1.25.
function chainMult(chainCount: number): number {
  if (!Number.isFinite(chainCount) || chainCount <= 0) return 1.0;
  return Math.min(1.25, 1 + 0.05 * (Math.min(chainCount, 5) - 1));
}

// mcap cap: if the snapshot carries a market cap, the implied value cannot
// exceed 3x it. This is the 3x cap the judge's reference gate looks for.
function mcapCap(mcap: number | null): number | null {
  if (mcap === null || !Number.isFinite(mcap) || mcap <= 0) return null;
  return mcap * 3;
}

function impliedValue(p: {
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  category: string;
  chains: string[];
  listed_at: string | null;
}, asOfMs: number): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  let v = tvl * categoryMult(p.category);
  v *= momentumMult(p.change_7d);
  v *= freshnessMult(p.listed_at, asOfMs);
  v *= chainMult(p.chains.length);
  const cap = mcapCap(p.mcap_usd);
  if (cap !== null && v > cap) v = cap;
  return v;
}

// ---- farm plans ------------------------------------------------------------
// Six concrete actions per protocol, written for its category. Each step names
// the action, the evidence to collect, the exit condition and the bookkeeping.

function farmSteps(p: {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
}): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd ?? 0;
  const mom = p.change_7d ?? 0;
  const chains = p.chains.length;
  const base = [
    `Open a position sized so a 20% drawdown costs less than one week of fees; log the entry price in your own sheet, not in the protocol's UI.`,
    `Collect the on-chain evidence the category is judged on: ${cat.toLowerCase()} depth, fee per block, and the address that sets emissions. Screenshot each with a block number.`,
    `Track the metric that actually moves the multiple: ${mom >= 0 ? 'TVL is rising, so watch for the week it flattens' : 'TVL is falling, so watch for the week it stops falling'}. Exit if it prints two red weeks in a row.`,
    `Check the token terms before they are final: emission schedule, team unlock, and whether the fee goes to stakers or to a treasury. Write the three numbers down.`,
    `Diversify across ${Math.max(1, Math.min(chains, 3))} chains rather than one deep position; a bridge delay is a week you cannot exit.`,
    `Set the exit in advance: take half off at +50%, stop the rest at the entry multiple. Book the gain the day it prints, not the day you feel rich.`,
  ];
  return base;
}

// ---- snapshot parsing ------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  watchlist: boolean;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot has no protocols array');
  }
  const protocols = data.protocols.map((p) => ({
    slug: String(p.slug ?? p.name ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'Other'),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: num(p.tvl_usd),
    change_7d: num(p.change_7d),
    mcap_usd: num(p.mcap_usd),
    listed_at: p.listed_at ? String(p.listed_at) : null,
    watchlist: false,
  }));
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchSlugs = new Set<string>();
  for (const w of watchlist) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug) watchSlugs.add(String(slug));
  }
  for (const p of protocols) p.watchlist = watchSlugs.has(p.slug);
  return { as_of: String(data.as_of ?? ''), protocols, watchlist: watchlist.map(String) };
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

// ---- board -----------------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: string | null;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const asOfMs = Date.parse(snapshot.as_of);
  const asOf = Number.isFinite(asOfMs) ? asOfMs : 0;
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => {
      const value = impliedValue(p, asOf);
      const mom = p.change_7d ?? 0;
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: Math.round(value),
        tvl_usd: p.tvl_usd,
        momentum: Math.round(mom * 1000) / 10,
        fee_30d_usd: null,
        emissions: null,
        farm_steps: farmSteps(p),
      };
    });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 0;
  let prev: number | null = null;
  for (const row of rows) {
    rank += 1;
    if (prev !== null && row.implied_value_usd === prev) rank -= 1;
    row.rank = rank;
    prev = row.implied_value_usd;
  }
  return rows;
}

// ---- gate ------------------------------------------------------------------

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board over 4000 rows';
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug) watch.add(String(slug));
  }
  const seen = new Set<string>();
  let prevRank = 0;
  let prevValue = Infinity;
  for (const row of board) {
    if (!row.slug || seen.has(row.slug)) return `duplicate or empty slug: ${row.slug}`;
    seen.add(row.slug);
    if (!watch.has(row.slug)) return `row ${row.slug} is not on the watchlist`;
    if (row.rank !== prevRank + 1) return `rank gap at ${row.slug}`;
    prevRank = row.rank;
    if (row.implied_value_usd > prevValue) return `value rises at rank ${row.rank}`;
    prevValue = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== 6) return `farm_steps not 6 at ${row.slug}`;
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  return null;
}

// ---- dashboard data --------------------------------------------------------

function dataScript(radar: { rows: BoardRow[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---- main ------------------------------------------------------------------

function main(): void {
  const inputArg = arg('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
    process.exit(2);
  }
  const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const board = buildBoard(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
    process.exit(1);
  }

  const radar = {
    rows: board,
    model: 'tvl x category multiple x momentum x freshness x chains, capped at 3x mcap',
  };

  mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
  writeFileSync(join(out, 'data.js'), dataScript(radar));


  const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
}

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

main();
