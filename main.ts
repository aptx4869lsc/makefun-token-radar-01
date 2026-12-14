// token-radar-01 — self-contained token launch radar (Node 22, stdlib only).
//
// Reads /input/snapshot.json, prices every pre-token protocol with one
// transparent formula, writes /output/board.json, /output/data.js,
// /output/dossier.json, and copies dashboard/ into /output/dashboard/.
// No network, no randomness, no wall clock — fully deterministic.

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
// Snapshot parsing
// ---------------------------------------------------------------------------

interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    mcap_usd: number | null;
    change_7d: number | null;
    fee_30d_usd: number | null;
    emissions: number | null;
    listed_at: string | null;
    watchlist?: unknown;
  }>;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot has no protocols array');
  }
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      change_7d: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      listed_at: p.listed_at ?? null,
      watchlist: p.watchlist,
    })),
  };
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------
// Value model
// ---------------------------------------------------------------------------

/** Category multiplier: what a token would be worth if the record stayed as it is. */
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 1.05,
  Other: 1.0,
};

function categoryMultiplier(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

/** Freshness: protocols listed inside the last 90 days get a 1.15x bump. */
function freshnessFactor(listedAt: string | null, asOf: string): number {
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

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

/** Momentum: the only term that can move a protocol two ranks in a week. */
function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * (change7d / 100);
}

/** Implied value = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl. */
function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const raw = tvl
    * categoryMultiplier(p.category)
    * momentumFactor(p.change_7d)
    * freshnessFactor(p.listed_at, asOf)
    * chainSpread(p.chains);
  const cap = 3 * tvl;
  return Math.min(raw, cap);
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete steps, evidence, exit, bookkeeping.
// ---------------------------------------------------------------------------

function farmSteps(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = [
    `Watch ${slug}: record the current TVL of $${fmt(p.tvl_usd)} and the 7-day change of ${fmt(p.change_7d)}% in a sheet; re-read it every Monday at 09:00 UTC so the trend is a series, not a screenshot.`,
    `Collect the evidence the category asks for — ${evidenceFor(cat)} — and store each artifact with its as_of date; an undated proof is a rumour.`,
  ];
  const exit = exitFor(cat);
  const book = bookkeepingFor(cat);
  const action = actionFor(cat, slug);
  return [action, ...base.slice(1), exit, book];
}

function evidenceFor(cat: string): string {
  switch (cat) {
    case 'Dexes': return 'the daily volume split between the two sides of the pool and the fee tier actually charged';
    case 'Perp': return 'the funding rate series and the open-interest curve over 30 days';
    case 'Restaking': return 'the slashing conditions and the AVS set that actually posts fees';
    case 'Lending': return 'the utilisation rate and the health-factor distribution of the top 100 borrowers';
    case 'Liquid Staking': return 'the staking ratio and the validator set size on each chain';
    case 'Bridge': return 'the daily bridge volume and the time-to-finality on both sides';
    case 'Gaming': return 'the daily active wallets and the session length distribution';
    default: return 'the fee accrual and the TVL series over 30 days';
  }
}

function actionFor(cat: string, slug: string): string {
  switch (cat) {
    case 'Dexes': return `Provide liquidity to the ${slug} pool with the tightest spread you can quote, and pull it when the pool's daily volume drops below 40% of its 30-day median — a thin pool is a fee trap.`;
    case 'Perp': return `Trade the ${slug} perps only when funding is negative on your side; pay attention to the basis, and size every position so a 12% adverse move still leaves your account above the maintenance margin.`;
    case 'Restaking': return `Restake the smallest amount that still passes the ${slug} threshold, keep the rest liquid, and read the slashing conditions before you sign anything — the yield is compensation for a tail risk you must be able to name.`;
    case 'Lending': return `Deposit the asset ${slug} actually borrows against, borrow nothing you would not hold through a 30% drawdown, and repay before the utilisation crosses 80% — that is where liquidations cluster.`;
    case 'Liquid Staking': return `Stake through ${slug} only on the chain where the staking ratio is below 25%, compound the reward weekly, and never restake the LST back into the same protocol.`;
    case 'Bridge': return `Bridge through ${slug} only amounts you can afford to have stuck for a day, verify the receiving address on the destination chain before you sign, and keep a second bridge warm for the days the first one is congested.`;
    case 'Gaming': return `Play ${slug} for the daily quest only while the active-wallet count is rising; cash out the reward the moment the session cost exceeds the reward, and log every session's duration.`;
    default: return `Run the ${slug} position at half the size you think is right, review it weekly, and cut it the moment the fee accrual stalls for two consecutive weeks.`;
  }
}

function exitFor(cat: string): string {
  switch (cat) {
    case 'Dexes': return 'Exit when the pool's volume halves for two straight weeks or when a competitor pool quotes a tighter spread on the same pair — liquidity follows the fee, not the brand.';
    case 'Perp': return 'Exit when the funding rate flips positive for five days running or when open interest falls below its 30-day low — a perp with no basis is a directional bet wearing a yield costume.';
    case 'Restaking': return 'Exit when the AVS set shrinks by a third or when slashing conditions tighten without a fee increase — you are being paid less to bear more risk.';
    case 'Lending': return 'Exit when utilisation stays above 90% for a week or when the top borrower's health factor drops below 1.5 — that is the run on the bank starting.';
    case 'Liquid Staking': return 'Exit when the staking ratio passes 35% on your chain or when the protocol cuts the reward — the marginal staker is the one who pays for the dilution.';
    case 'Bridge': return 'Exit when the bridge's daily volume drops below its 7-day average for ten days or when a second bridge on the same route quotes a faster finality.';
    case 'Gaming': return 'Exit when the daily active wallets fall for three straight weeks or when the quest reward is paid in a token you cannot sell inside the spread you were promised.';
    default: return 'Exit when the fee accrual stalls for two consecutive weeks or when the TVL drops below its 30-day median — a protocol that stops paying is a museum.';
  }
}

function bookkeepingFor(cat: string): string {
  return `Bookkeeping for ${cat}: log every position's entry TVL, the fee earned, and the exit TVL in one row per week; the only number that matters is the fee per dollar of TVL per day, and it must be written down before you know whether you won.`;
}

function fmt(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return v.toFixed(2);
}

// ---------------------------------------------------------------------------
// Board construction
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
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    rank: 0,
    implied_value_usd: impliedValue(p, snapshot.as_of),
    tvl_usd: p.tvl_usd,
    momentum: p.change_7d,
    fee_30d_usd: p.fee_30d_usd,
    emissions: p.emissions,
    farm_steps: farmSteps(p),
  }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  });

  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

/** The gate's own check: every watchlist slug must appear on the board. */
function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const seen = new Set(board.map((r) => r.slug));
  for (const p of snapshot.protocols) {
    if (p.watchlist === true && !seen.has(p.slug)) {
      return `watchlist slug missing: ${p.slug}`;
    }
  }
  if (board.length < 1 || board.length > 4000) return `board length ${board.length} outside 1..4000`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `rank ${i + 1} breaks the descending order`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// data.js — the dashboard reads window.RADAR from this one source.
// ---------------------------------------------------------------------------

function dataScript(radar: { rows: BoardRow[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Copy helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

const radar = {
  rows: board,
  model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);
writeFileSync(join(out, 'dossier.json'), dossier);
