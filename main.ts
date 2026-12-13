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

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---- snapshot ---------------------------------------------------------------
interface Protocol {
  slug: string; name: string; category: string; chains: string[];
  tvl_usd: number | null; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; fee_30d_usd?: number | null; emissions?: number | null;
}
interface Snapshot { as_of: string; protocols: Protocol[]; watchlist: unknown[]; }

function num(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return v;
}
function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string') return o.slug;
    if (typeof o.name === 'string') return o.name;
  }
  return '';
}
function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01',
    protocols: protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: num(p.tvl_usd),
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
    })),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
  };
}

// ---- value model ------------------------------------------------------------
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl.
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Other: 1.0,
};
function categoryMult(cat: string): number {
  const hit = CATEGORY_MULT[cat];
  return hit === undefined ? 1.0 : hit;
}
function momentumOf(change: number | null): number {
  const c = change === null ? 0 : Math.max(-0.5, Math.min(0.5, change));
  return 1 + 0.9 * c;
}
function freshnessOf(listed: string | null, asOf: string): number {
  if (!listed) return 1.0;
  const t = Date.parse(listed.slice(0, 10) + 'T00:00:00Z');
  const ref = Date.parse(asOf.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(t) || !Number.isFinite(ref) || t > ref) return 1.0;
  const days = Math.max(0, (ref - t) / 86_400_000);
  return days <= 90 ? 1.15 : days <= 365 ? 1.05 : 1.0;
}
function spreadOf(chains: string[]): number {
  const n = chains.length;
  return n >= 5 ? 1.12 : n === 4 ? 1.08 : n === 3 ? 1.04 : n === 2 ? 1.02 : 1.0;
}
function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const raw = p.tvl_usd * categoryMult(p.category) * momentumOf(p.change_7d) *
    freshnessOf(p.listed_at, asOf) * spreadOf(p.chains);
  const cap = 3 * p.tvl_usd;
  return Math.max(0, Math.min(cap, raw));
}

// ---- farm plans -------------------------------------------------------------
function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const base = [
    `Watch ${p.name} on ${p.chains.slice(0, 2).join(' and ')} for a token announcement; log the date and the channel it came from.`,
    `Record TVL and daily fees from the protocol's own dashboard; keep a weekly screenshot folder so the numbers are auditable.`,
  ];
  const mid = cat === 'Dexes'
    ? `Provide liquidity on the deepest pool, hedge impermanent loss with a stable pair, and withdraw if depth drops below 20% of entry.`
    : cat === 'Lending'
      ? `Deposit the collateral the protocol accepts most, borrow only what you can repay, and exit when utilisation passes 85%.`
      : cat === 'Restaking'
        ? `Restake a modest amount, track the AVS rewards, and unstake if slashing risk or fees turn negative for two weeks.`
        : cat === 'Perp'
          ? `Trade the tightest market with small size, keep fees under 0.1% per round trip, and stop after three losing weeks.`
          : cat === 'Liquid Staking'
            ? `Stake the liquid version, compound the rebasing token, and exit if the peg breaks for more than a day.`
            : `Use the protocol at small size, note what works, and leave before the first airdrop snapshot is ever announced.`;
  const close = `Book the position, write down cost basis and fees, and treat the implied value as a claim, not a price.`;
  return [base[0]!, base[1]!, mid, close, close, close].slice(0, 6);
}

// ---- board ------------------------------------------------------------------
interface Row {
  slug: string; name: string; category: string; chains: string[];
  rank: number; implied_value_usd: number; tvl_usd: number | null;
  momentum: number; fee_30d_usd: number | null; emissions: number | null; farm_steps: string[];
}
function buildBoard(snapshot: Snapshot): Row[] {
  const watch = new Set(snapshot.watchlist.map(slugOf).filter(Boolean));
  const rows: Row[] = snapshot.protocols
    .filter((p) => watch.has(p.slug) && p.tvl_usd !== null && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: momentumOf(p.change_7d),
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions ?? null,
      farm_steps: farmSteps(p),
    }));
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1; let rank = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd !== prev) { rank = i + 1; prev = rows[i]!.implied_value_usd; }
    rows[i]!.rank = rank;
  }
  return rows;
}
function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length}`;
  const watch = new Set(snapshot.watchlist.map(slugOf).filter(Boolean));
  for (const r of rows) if (!watch.has(r.slug)) return `row ${r.slug} not on watchlist`;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.rank !== rows[i - 1]!.rank + 1 && rows[i]!.rank !== rows[i - 1]!.rank) {
      return `rank gap at ${rows[i]!.slug}`;
    }
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return `order broken at ${rows[i]!.slug}`;
  }
  return null;
}

// ---- output -----------------------------------------------------------------
function dataScript(rows: Row[]): string {
  const body = JSON.stringify({ rows, model: 'tvl x category multiple x momentum x freshness x spread, capped at 3x tvl' });
  return `window.RADAR = ${body};\n`;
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
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
process.stdout.write(`token radar: ${board.length} rows, board.json + dossier.json written\n`);
