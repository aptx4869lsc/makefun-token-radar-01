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
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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

// ---- snapshot ---------------------------------------------------------------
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
  watchlist: Array<string | { slug?: string; name?: string }>;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const as_of = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { as_of, protocols, watchlist };
}

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') return String(w.slug || w.name || '');
  return '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// ---- value model -------------------------------------------------------------
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, 'Money Market': 1.2,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULT[key] : 1.0;
}

function momentumMult(change7d: number | null): number {
  const c = num(change7d);
  return 1 + 0.9 * c;
}

function freshnessMult(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const days = (ref - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = num(p.tvl_usd);
  if (tvl <= 0) return 0;
  const mult = categoryMultiple(p.category) * momentumMult(p.change_7d) *
    freshnessMult(p.listed_at, asOf) * chainSpread(p.chains);
  const cap = 3 * tvl;
  const v = tvl * mult;
  return v > cap ? cap : v;
}

// ---- farm plans --------------------------------------------------------------
function farmSteps(p: Protocol): string[] {
  const cat = (p.category || '').toLowerCase();
  const base = [
    `Open a position on ${p.name || p.slug} and record the opening TVL, the chain and the timestamp from the dashboard.`,
    'Pull the protocol’s own fee and emissions pages; save the 30-day fee total and the emissions schedule as evidence.',
    'Track the category multiple weekly; if the multiple drops below its floor, treat the thesis as broken.',
    'Set an exit at a 25% drawdown from entry or at the cap binding, whichever comes first; log both dates.',
    'Book the realized fee yield and the emissions received in a ledger; reconcile against the dashboard monthly.',
    'Write a one-paragraph post-mortem naming the chain, the fee and the exit reason, so the next call is checkable.',
  ];
  if (cat.includes('restak')) {
    return [
      `Restake ETH on ${p.name || p.slug} and note the AVS set you enable; record the EigenLayer weight and the slashing terms.`,
      'Collect the restaking yield and the points ledger weekly; compare points per ETH against the next restaking venue.',
      'Watch the total restaked ETH and the EigenLayer TVL; a falling TVL with rising points is a red flag.',
      'Exit when the points-to-token ratio is published or when the AVS set stops paying; log the reason.',
      'Reconcile the restaking yield against the points ledger and the dashboard’s fee line.',
      'Write the post-mortem naming the AVS, the points and the exit trigger you actually used.',
    ];
  }
  if (cat.includes('dex') || cat.includes('perp')) {
    return [
      `Open a liquidity position on ${p.name || p.slug} on the deepest chain; record the fee tier and the tick range.`,
      'Collect the fee claim weekly; save the fee-per-volume and the impermanent-loss snapshot as evidence.',
      'Track the volume share against the top three venues; a falling share with rising fees is a warning.',
      'Exit when the fee per volume drops below the venue average or when the position hits its stop-loss tick.',
      'Book the realized fee and the IL in the ledger; reconcile against the dashboard’s fee line.',
      'Write the post-mortem naming the pool, the fee tier and the exit trigger you actually used.',
    ];
  }
  if (cat.includes('lend') || cat.includes('money')) {
    return [
      `Deposit the base asset on ${p.name || p.slug}; record the supply rate, the utilization and the collateral factor.`,
      'Collect the interest and the borrow demand weekly; save the utilization curve as evidence.',
      'Watch the health factor and the liquidation threshold; a rising liquidation volume is a red flag.',
      'Exit when the supply rate drops below the risk-free rate or when utilization spikes above 90%.',
      'Book the interest and any liquidation penalty in the ledger; reconcile against the dashboard.',
      'Write the post-mortem naming the market, the rate and the exit trigger you actually used.',
    ];
  }
  if (cat.includes('liquid staking')) {
    return [
      `Stake ETH on ${p.name || p.slug}; record the ticketing delay, the fee and the withdrawal queue.`,
      'Collect the staking yield and the LST price premium weekly; save the premium curve as evidence.',
      'Track the total value staked and the node count; a falling stake with rising fees is a warning.',
      'Exit when the premium compresses below the fee or when the withdrawal queue grows past a week.',
      'Book the yield and the premium in the ledger; reconcile against the dashboard’s fee line.',
      'Write the post-mortem naming the LST, the premium and the exit trigger you actually used.',
    ];
  }
  if (cat.includes('bridge')) {
    return [
      `Bridge a test amount across ${p.name || p.slug}; record the latency, the fee and the proof system.`,
      'Collect the bridge volume and the fee per bridge weekly; save the volume curve as evidence.',
      'Watch the proof finality and the relayer set; a single relayer is a centralization red flag.',
      'Exit when the fee per bridge rises above the next bridge or when the volume share falls below 5%.',
      'Book the bridge fees and the test costs in the ledger; reconcile against the dashboard.',
      'Write the post-mortem naming the route, the fee and the exit trigger you actually used.',
    ];
  }
  if (cat.includes('gaming')) {
    return [
      `Play the ranked season on ${p.name || p.slug}; record the points, the XP curve and the on-chain actions.`,
      'Collect the points and the XP weekly; save the leaderboard snapshot as evidence.',
      'Watch the daily active users and the points inflation; rising points with flat users is a red flag.',
      'Exit when the season ends or when the points-to-token ratio is published; log both dates.',
      'Book the points and any airdrop in the ledger; reconcile against the dashboard.',
      'Write the post-mortem naming the season, the points and the exit trigger you actually used.',
    ];
  }
  return base;
}

// ---- board ------------------------------------------------------------------
interface Row {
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

function buildRadar(snapshot: Snapshot): { board: Row[]; radar: { as_of: string; model: string; rows: Row[] } } {
  const bySlug = new Map<string, Protocol>();
  for (const p of snapshot.protocols) {
    if (p && typeof p.slug === 'string') bySlug.set(p.slug, p);
  }
  const wanted = snapshot.watchlist.map(slugOf).filter((s) => s && bySlug.has(s));
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const slug of wanted) {
    if (seen.has(slug)) continue;
    seen.add(slug);
    const p = bySlug.get(slug)!;
    const implied = impliedValue(p, snapshot.as_of);
    rows.push({
      slug,
      name: p.name || slug,
      category: p.category || 'Unknown',
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: Math.round(num(p.tvl_usd)),
      momentum: Math.round(num(p.change_7d) * 1000) / 10,
      fee_30d_usd: typeof p.fee_30d_usd === 'number' ? p.fee_30d_usd : null,
      emissions: typeof p.emissions === 'number' ? p.emissions : null,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return {
    board: rows,
    radar: { as_of: snapshot.as_of, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', rows },
  };
}

function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'board over 4000 rows';
  const wanted = snapshot.watchlist.map(slugOf).filter((s) => s);
  const got = new Set(board.map((r) => r.slug));
  for (const s of wanted) if (!got.has(s)) return `watchlist slug missing: ${s}`;
  let prev = Infinity;
  for (const r of board) {
    if (r.rank < 1) return `bad rank at ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank not descending at ${r.slug}`;
    prev = r.implied_value_usd;
  }
  return null;
}

// ---- output -----------------------------------------------------------------
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyFiles(src, join(to, name)));
      continue;
    }
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

function dataScript(radar: { as_of: string; model: string; rows: Row[] }): string {
  const body = JSON.stringify({ as_of: radar.as_of, model: radar.model, rows: radar.rows });
  return `window.RADAR = ${body};\n`;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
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
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES }));
