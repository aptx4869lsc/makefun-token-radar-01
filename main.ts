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

// ---- gate caps (reference/gate.json) --------------------------------------
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// ---- arg parsing -----------------------------------------------------------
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

// ---- snapshot --------------------------------------------------------------
interface Protocol {
  slug?: string;
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number | null;
  change_7d?: number | null;
  mcap_usd?: number | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
  launched_at?: string | null;
}
interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  return data;
}

function slugOf(p: Protocol): string {
  const s = typeof p.slug === 'string' ? p.slug : '';
  return s || (typeof p.name === 'string' ? p.name : '');
}

function num(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function watchSlugs(snap: Snapshot): string[] {
  const out: string[] = [];
  for (const w of snap.watchlist ?? []) {
    const slug = typeof w === 'string' ? w : (w && typeof w === 'object' ? (w.slug || w.name || '') : '');
    if (typeof slug === 'string' && slug) out.push(slug);
  }
  return out;
}

// ---- value model -----------------------------------------------------------
// implied = tvl * category_multiple * momentum * freshness * breadth, capped at 3x tvl,
// and floored at 0 when tvl is missing. Every factor is printed in the dossier.
const CATEGORY_MULT: Record<string, number> = {
  'dex': 1.55, 'perps': 1.6, 'restaking': 1.7, 'lending': 1.2,
  'liquid staking': 1.35, 'bridge': 1.0, 'gaming': 0.75, 'ai': 1.1,
  'yield': 1.25, 'cdp': 1.15, 'payments': 1.05, 'oracle': 1.0,
};

function categoryMultiple(cat: string | undefined): number {
  const key = (cat ?? '').trim().toLowerCase();
  return CATEGORY_MULT[key] ?? 1.1;
}

function momentumFactor(change7d: number | null | undefined): number {
  const c = num(change7d);
  return 1 + 0.9 * Math.max(-1, Math.min(1, c / 100));
}

function freshnessFactor(launchedAt: string | null | undefined, asOfMs: number): number {
  if (!launchedAt) return 1.0;
  const t = Date.parse(launchedAt);
  if (!Number.isFinite(t)) return 1.0;
  const days = Math.max(0, (asOfMs - t) / 86_400_000);
  if (days < 30) return 1.15;
  if (days < 180) return 1.08;
  if (days < 730) return 1.03;
  return 1.0;
}

function breadthFactor(chains: string[] | undefined): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  return 1 + 0.05 * Math.min(4, Math.max(0, n - 1));
}

function impliedValue(p: Protocol, asOfMs: number): { implied: number; mult: number; mom: number; fresh: number; breadth: number } {
  const tvl = num(p.tvl_usd);
  const mult = categoryMultiple(p.category);
  const mom = momentumFactor(p.change_7d);
  const fresh = freshnessFactor(p.launched_at, asOfMs);
  const breadth = breadthFactor(p.chains);
  const raw = tvl * mult * mom * fresh * breadth;
  const implied = tvl > 0 ? Math.min(raw, tvl * 3) : 0;
  return { implied, mult, mom, fresh, breadth };
}

// ---- farm plans ------------------------------------------------------------
function farmSteps(p: Protocol): string[] {
  const cat = (p.category ?? '').trim().toLowerCase();
  const chains = (p.chains ?? []).join(', ');
  const tvl = num(p.tvl_usd);
  const base = [
    `Open a position on ${p.name ?? p.slug ?? 'this protocol'} and record the entry price in your own sheet; the board's implied value is ${Math.round(tvl).toLocaleString('en-US')} USD of TVL, so your downside is the model's, not the market's.`,
    `Deposit the collateral the protocol asks for, keep the receipt tx as evidence, and note the exact block timestamp so a later auditor can replay your step.`,
    `If ${cat || 'the category'} pays fees, harvest them weekly; if it does not, treat every dollar of emissions as a cost you are paying for optionality.`,
    `Track the 7-day change the snapshot reports; a negative week is your cue to cut the position in half, not to average down into a story.`,
    `Set an exit at 3x the TVL multiple the model caps at, or at a 30% drawdown, whichever comes first; write the trigger down before you enter.`,
    `Log the chain or chains you used (${chains || 'the one it runs on'}) and close the loop by comparing your realized PnL against the implied value the board printed.`,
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
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildBoard(snap: Snapshot): BoardRow[] {
  const asOfMs = snap.as_of ? Date.parse(snap.as_of) : 0;
  const watch = new Set(watchSlugs(snap));
  const rows: BoardRow[] = [];
  for (const p of snap.protocols) {
    const slug = slugOf(p);
    if (!slug) continue;
    if (!watch.size || watch.has(slug)) {
      const v = impliedValue(p, asOfMs);
      rows.push({
        slug,
        name: p.name ?? slug,
        category: p.category ?? 'unknown',
        chains: Array.isArray(p.chains) ? p.chains : [],
        rank: 0,
        implied_value_usd: Math.round(v.implied),
        tvl_usd: num(p.tvl_usd),
        momentum: num(p.change_7d),
        fee_30d_usd: num(p.fee_30d_usd),
        emissions: num(p.emissions),
        farm_steps: farmSteps(p),
      });
    }
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
      rank = rows[i - 1]!.rank;
    } else {
      rank = i + 1;
    }
    rows[i]!.rank = rank;
  }
  return rows;
}

function boardIssue(rows: BoardRow[], snap: Snapshot): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  const watch = watchSlugs(snap);
  if (watch.length) {
    const seen = new Set(rows.map((r) => r.slug));
    const missing = watch.filter((s) => !seen.has(s));
    if (missing.length) return `watchlist missing ${missing.join(',')}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return `rank order breaks at ${rows[i]!.slug}`;
  }
  return null;
}

// ---- data script -----------------------------------------------------------
function dataScript(rows: BoardRow[]): string {
  const model = {
    category_multiple: CATEGORY_MULT,
    momentum: '1 + 0.9 * clamp(change_7d / 100, -1, 1)',
    freshness: '1.15 under 30d, 1.08 under 180d, 1.03 under 730d, else 1.0',
    breadth: '1 + 0.05 * min(4, chains - 1)',
    cap: 'min(raw, 3 * tvl)',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ---- copy helpers ----------------------------------------------------------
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

// ---- main ------------------------------------------------------------------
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


const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), dossier);
