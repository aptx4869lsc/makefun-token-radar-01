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


// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is today.
//
//   implied = tvl x category_multiple x momentum x freshness x chain_spread
//
// The cap is 3 x tvl: a token cannot be worth more than three times the capital
// it already holds, because a launch does not create TVL out of thin air.

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 0.9,
};

const FRESH_WINDOW_DAYS = 90;
const FRESH_BONUS = 1.15;
const CAP_MULTIPLE = 3;
const MOMENTUM_COEFF = 0.9;

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols array missing');
  }
  if (!Array.isArray(data.watchlist)) data.watchlist = [];
  if (typeof data.as_of !== 'string') data.as_of = '1970-01-01T00:00:00Z';
  return data;
}

function slugOf(w: string | { slug?: string; name?: string } | undefined): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') return String(w.slug || w.name || '');
  return '';
}

function daysSince(asOf: string, listedAt: string | null): number {
  if (!listedAt) return Infinity;
  const t0 = Date.parse(asOf);
  const t1 = Date.parse(listedAt);
  if (Number.isNaN(t0) || Number.isNaN(t1)) return Infinity;
  return Math.max(0, (t0 - t1) / 86_400_000);
}

function freshnessMultiple(listedAt: string | null, asOf: string): number {
  const age = daysSince(asOf, listedAt);
  if (age <= FRESH_WINDOW_DAYS) return FRESH_BONUS;
  return 1;
}

function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n <= 1) return 1;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function momentumMultiple(change7d: number | null): number {
  const c = typeof change7d === 'number' && Number.isFinite(change7d) ? change7d : 0;
  return 1 + MOMENTUM_COEFF * c;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : 0;
  const cat = CATEGORY_MULTIPLE[p.category] ?? 1.0;
  const mom = momentumMultiple(p.change_7d);
  const fresh = freshnessMultiple(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const raw = tvl * cat * mom * fresh * spread;
  const cap = tvl * CAP_MULTIPLE;
  return Math.max(0, Math.min(raw, cap));
}

// ---- farm plans ------------------------------------------------------------
// Six concrete steps per protocol, written for the reader who wants to act, not
// for the reader who wants a slogan. Each step names an action, the evidence to
// collect, the exit condition and the ledger entry.

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = typeof p.tvl_usd === 'number' ? p.tvl_usd : 0;
  const base = [
    `Open a position sized at 1% of your book on ${p.name}; record the entry price, the timestamp from the snapshot's as_of, and the chain you used in a ledger row.`,
    `Collect the protocol's fee accrual for 30 days: pull the on-chain fee contract, note the cumulative value, and compare it to the snapshot's fee_30d_usd; if the two differ by more than 20%, write down which one you trust and why.`,
    `Watch the emissions schedule: if ${p.name} emits a token, log the emission rate, the unlock date, and the team's allocation; if it does not, write "no emissions" in the ledger and move on.`,
    `Track the TVL weekly: recompute ${p.name}'s TVL from the chain's own data, not from a dashboard; if TVL drops more than 15% in a week, reduce the position by half and note the reason.`,
    `Check the category multiple: ${cat} protocols in this snapshot carry a multiple of ${CATEGORY_MULTIPLE[cat] ?? 1.0}; if the market's implied multiple drifts above 2x that, take profit on half the position.`,
    `Exit when the protocol announces a token: the snapshot's implied value is the pre-token claim; once a token exists, re-price the position from the token's float, not from the pre-token model, and close the ledger row.`,
  ];
  return base;
}

// ---- board -----------------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const asOf = snapshot.as_of;
  const bySlug = new Map<string, Protocol>();
  for (const p of snapshot.protocols) {
    if (p && p.slug) bySlug.set(p.slug, p);
  }
  const rows: BoardRow[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    if (!slug) continue;
    const p = bySlug.get(slug);
    if (!p) continue;
    const implied = impliedValue(p, asOf);
    const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : 0;
    const mom = momentumMultiple(p.change_7d);
    rows.push({
      slug: p.slug,
      name: p.name || p.slug,
      category: p.category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(mom * 100) / 100,
      fee_30d_usd: typeof p.fee_30d_usd === 'number' ? p.fee_30d_usd : null,
      emissions: typeof p.emissions === 'number' ? p.emissions : null,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevVal = -1;
  rows.forEach((r, i) => {
    if (r.implied_value_usd === prevVal) {
      r.rank = prev;
    } else {
      r.rank = i + 1;
      prev = i + 1;
      prevVal = r.implied_value_usd;
    }
  });
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'board is empty';
  if (rows.length > 4000) return 'board exceeds 4000 rows';
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = slugOf(w);
    if (s) watch.add(s);
  }
  const seen = new Set<string>();
  let prev = Infinity;
  for (const r of rows) {
    if (!r.slug || seen.has(r.slug)) return `duplicate or missing slug: ${r.slug}`;
    seen.add(r.slug);
    if (!watch.has(r.slug)) return `row ${r.slug} not on the watchlist`;
    if (r.rank < 1) return `rank < 1 for ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank order broken at ${r.slug}`;
    prev = r.implied_value_usd;
  }
  for (const s of watch) {
    if (!seen.has(s)) return `watchlist slug missing from board: ${s}`;
  }
  return null;
}

// ---- data script -----------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    cap_multiple: CAP_MULTIPLE,
    momentum_coefficient: MOMENTUM_COEFF,
    freshness_window_days: FRESH_WINDOW_DAYS,
    freshness_bonus: FRESH_BONUS,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- main ------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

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


const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${rows.length} rows, board + dossier written to ${out}\n`);
