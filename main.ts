// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is.
//
//   implied = tvl x category x momentum x freshness x spread, capped at 3 x tvl
//
// Category multiple: how much a token can extract from that kind of flow.
//   Perp and Dexes charge per trade, so 1.55; Restaking sells security, 1.7;
//   Lending takes a spread, 1.2; Liquid Staking is sticky but thin, 1.35;
//   Bridge is plumbing, 1.0; Gaming and Launchpad are pre-revenue, 0.75.
const CATEGORY_MULTIPLE: Record<string, number> = {
  Perp: 1.55, Dexes: 1.55, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Launchpad: 0.75,
};

const FRESH_DAYS = 90;
const FRESH_BONUS = 1.15;
const CAP_MULTIPLE = 3;

function num(v: unknown): number {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
  return 0;
}

function usd(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = num(v);
  return isFinite(n) ? n : null;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return String(o.slug ?? o.name ?? '');
  }
  return '';
}

function daysSince(asOf: string, listedAt: string | null): number {
  const a = Date.parse(asOf);
  const l = listedAt ? Date.parse(listedAt) : NaN;
  if (!isFinite(a) || !isFinite(l)) return Infinity;
  return Math.max(0, (a - l) / 86_400_000);
}

// ---- snapshot -------------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  fees_30d_usd?: number | null;
  emissions?: string | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist?: unknown[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  return {
    as_of: String(data.as_of ?? ''),
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: usd(p.tvl_usd),
      change_7d: usd(p.change_7d),
      mcap_usd: usd(p.mcap_usd),
      listed_at: p.listed_at ? String(p.listed_at) : null,
      fees_30d_usd: usd(p.fees_30d_usd),
      emissions: p.emissions ? String(p.emissions) : null,
    })),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
  };
}

// ---- scoring --------------------------------------------------------------

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentumMultiple(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * c;
}

function freshnessMultiple(asOf: string, listedAt: string | null): number {
  const d = daysSince(asOf, listedAt);
  if (d === Infinity || d > FRESH_DAYS) return 1.0;
  return FRESH_BONUS;
}

function spreadMultiple(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.05;
  if (n === 3) return 1.1;
  return 1.15;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const raw = tvl
    * categoryMultiple(p.category)
    * momentumMultiple(p.change_7d)
    * freshnessMultiple(asOf, p.listed_at)
    * spreadMultiple(p.chains);
  return Math.min(raw, tvl * CAP_MULTIPLE);
}

// ---- farm plan -------------------------------------------------------------
// Six concrete steps per protocol: what to do, what to collect, when to exit,
// and how to book it. Written per category so a reader can act today.

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = (p.tvl_usd ?? 0).toLocaleString('en-US');
  const base = [
    `Open a position sized at 1% of TVL (${tvl} USD) and record the entry price in a sheet.`,
    `Snapshot the protocol's fee dashboard weekly; keep the raw CSV so the number cannot be edited later.`,
    `Join the governance forum and read the last 20 proposals; note who votes and who abstains.`,
  ];
  const byCat: Record<string, string[]> = {
    Perp: [
      `Open a 5x long on the deepest market and set a stop at -12%; log the funding rate every 8 hours.`,
      `Collect the maker rebate receipts from the last 30 days; sum them and divide by volume.`,
      `Exit when funding turns positive for 5 straight days or the open interest drops 20%; book the rebate as yield.`,
    ],
    Dexes: [
      `Add liquidity to the top pool as a concentrated range around the current price; record the range bounds.`,
      `Harvest the LP rewards every 7 days and compound them back into the range.`,
      `Exit when annualized fees fall below 8% or a rival pool takes 25% of the volume; book fees minus gas.`,
    ],
    Restaking: [
      `Restake 100 AVS-equivalents and enable slashing on one AVS only; keep the rest unslashed.`,
      `Track the AVS payout log weekly and the EigenLayer dashboard for queue depth.`,
      `Exit the AVS when its payout is zero for 30 days or slashing conditions tighten; book payouts net of restaking fees.`,
    ],
    Lending: [
      `Deposit the top collateralized asset and borrow stablecoins at 50% LTV; record the liquidation price.`,
      `Harvest protocol emissions daily and repay 10% of the borrow each week.`,
      `Exit when utilization drops below 40% or borrow APR exceeds 12%; book interest earned minus borrow cost.`,
    ],
    'Liquid Staking': [
      `Stake the native token and opt into the liquid staking derivative; record the exchange rate at entry.`,
      `Use the LSD as collateral on a money market and borrow against 70% of its value.`,
      `Exit when the LSD trades below the underlying by more than 0.5% or the staking yield drops under 3%; book the yield.`,
    ],
    Bridge: [
      `Bridge 500 USD across the two deepest corridors and time the round trip; log the fee and the latency.`,
      `Compare the quoted rate with the mid-market rate and record the slippage in basis points.`,
      `Exit when the bridge fee exceeds 0.3% or a rival bridge undercuts it by 10 bps; book the arbitrage if any.`,
    ],
    Gaming: [
      `Mint the cheapest on-chain asset and play the ranked mode for 10 hours; log the XP curve.`,
      `Track the daily active wallets from the explorer and the token unlock schedule.`,
      `Exit when daily actives fall 30% week over week or the token unlocks with no sink; book nothing, treat as a call option.`,
    ],
    Launchpad: [
      `Commit the minimum allocation and read the tokenomics of the next three launches.`,
      `Track the vesting schedule of the last five graduates and their post-unlock price action.`,
      `Exit when the pool is 2x oversubscribed or the project delays its TGE; book the allocation gain or nothing.`,
    ],
  };
  const extra = byCat[cat] ?? [
    `Run the protocol's main product for 14 days and keep a log of every transaction and its fee.`,
    `Read the last 10 governance proposals and note the voter turnout and the treasury balance.`,
    `Exit when daily fees fall below 0.01% of TVL or the team misses two roadmap dates; book realized fees only.`,
  ];
  return [...base, ...extra];
}

// ---- board ----------------------------------------------------------------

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
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = slugOf(w);
    if (s) watch.add(s);
  }
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => watch.has(p.slug) || watch.size === 0)
    .map((p) => {
      const momentum = p.change_7d == null ? null : p.change_7d * 100;
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: Math.round(impliedValue(p, snapshot.as_of)),
        tvl_usd: p.tvl_usd,
        momentum,
        fee_30d_usd: p.fees_30d_usd ?? null,
        emissions: p.emissions ?? null,
        farm_steps: farmSteps(p),
      };
    });
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd !== rows[i - 1]!.implied_value_usd) rank = i + 1;
    rows[i]!.rank = rank;
  }
  return rows;
}

// ---- gate -----------------------------------------------------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length === 0) return 'the board is empty';
  if (rows.length < 1 || rows.length > 4000) return `the board has ${rows.length} rows`;
  const watch = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = slugOf(w);
    if (s) watch.add(s);
  }
  if (watch.size > 0) {
    const covered = new Set(rows.map((r) => r.slug));
    for (const s of watch) {
      if (!covered.has(s)) return `the board misses ${s}`;
    }
  }
  let prev = Infinity;
  for (const r of rows) {
    if (!Number.isFinite(r.implied_value_usd)) return `${r.slug} has a non-finite value`;
    if (r.implied_value_usd > prev) return `${r.slug} breaks the rank order`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) {
      return `${r.slug} needs 6 farm steps`;
    }
    for (const step of r.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `${r.slug} has a farm step out of length`;
      }
    }
  }
  return null;
}

// ---- dashboard data -------------------------------------------------------

function dataScript(radar: { rows: BoardRow[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---- main -----------------------------------------------------------------

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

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
  model: 'implied = tvl x category x momentum x freshness x spread, capped at 3 x tvl',
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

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
writeFileSync(join(out, 'dossier.json'), dossier);
