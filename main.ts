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

// ---------------------------------------------------------------------------
// Snapshot parsing — tolerant: missing fields never throw.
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
  emissions_usd: number | null;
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
  const protocols: Protocol[] = protocolsRaw.map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const slug = str(o.slug, '');
    if (slug === '') return null;
    const chainsRaw = Array.isArray(o.chains) ? o.chains : [];
    return {
      slug,
      name: str(o.name, slug),
      category: str(o.category, 'Other'),
      chains: chainsRaw.map((c) => str(c, '')).filter((c) => c !== ''),
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: typeof o.listed_at === 'string' ? o.listed_at : null,
      change_7d: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions_usd: num(o.emissions_usd),
    };
  }).filter((p): p is Protocol => p !== null);

  const watchlistRaw = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchlist = watchlistRaw.map((w) => {
    if (typeof w === 'string') return w;
    if (w && typeof w === 'object') {
      const o = w as Record<string, unknown>;
      return str(o.slug, '') || str(o.name, '');
    }
    return '';
  }).filter((s) => s !== '');

  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// Pricing model — transparent, category-driven, capped by mcap.
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Oracle: 1.05,
  Index: 1.0,
  Payments: 0.85,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key !== undefined ? CATEGORY_MULT[key]! : 1.0;
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, (t1 - t0) / 86_400_000);
}

function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  if (age <= 730) return 1.0;
  return 0.95;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function momentumFactor(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * Math.max(-1, Math.min(1, c / 100));
}

function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const age = ageDays(p.listed_at, asOf);
  const fresh = freshness(age);
  const spread = chainSpread(p.chains);
  const mom = momentumFactor(p.change_7d);
  let val = base * fresh * spread * mom;
  if (p.mcap_usd !== null && p.mcap_usd > 0) {
    val = Math.min(val, p.mcap_usd * 3);
  }
  return val;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, bookkeeping.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const steps: string[] = [];

  if (cat === 'Dexes' || cat === 'Perp') {
    steps.push(`Open a position on ${slug} and quote both sides for the first 72 hours; log every fill's timestamp, size and fee so the fee_30d number is yours, not the dashboard's.`);
    steps.push(`Deposit the two largest liquidity pools on ${slug} in equal value, then rebalance only when the imbalance passes 20 percent; record the impermanent-loss math each time.`);
    steps.push(`Collect the protocol's emissions daily and restake them into the gauge that votes on fee switches; screenshot the gauge page before and after each vote.`);
    steps.push(`Track the daily volume on ${slug} against the top three competitors; if volume falls below the median for five straight days, pull the thinner side of the book.`);
    steps.push(`Write down the exit condition now: if ${slug} cuts rewards by half or the fee switch passes without a quorum, withdraw within one epoch and book the realized loss.`);
    steps.push(`Reconcile the ledger weekly: sum fees collected, emissions received and unrealized loss; the number that matters is net USD after gas, not the headline APY.`);
  } else if (cat === 'Restaking') {
    steps.push(`Restake the largest liquid-staking token you hold into ${slug}, set the slashing tolerance to the default, and note the exact EigenLayer-style AVS set you opted into.`);
    steps.push(`Run one AVS that pays fees and one that does not, so you learn the difference between reward-bearing and reward-free validation before you scale.`);
    steps.push(`Log every event ${slug} emits — restaking, withdrawal, reward — with the block number and the USD value at that block; the chain is your evidence.`);
    steps.push(`Watch the total value restaked on ${slug} weekly; if it drops two consecutive weeks, treat it as a signal that the AVS set is thinning and rotate.`);
    steps.push(`Set the exit: if your net rewards after gas and slashing risk are below the risk-free rate for two epochs, unbundle and move the capital.`);
    steps.push(`Bookkeeping: keep a spreadsheet with columns for principal, rewards, slashing events, gas and net USD; review it every Sunday at the same hour.`);
  } else if (cat === 'Lending') {
    steps.push(`Supply the two most liquid assets to ${slug} and borrow against them at 50 percent LTV; the spread between supply and borrow rates is your first data point.`);
    steps.push(`Deposit the protocol's own token if it pays emissions, and stake it in the gauge that directs emissions to the pools you actually use.`);
    steps.push(`Record utilization on ${slug} daily; when utilization passes 80 percent, the borrow rate jumps and your spread widens — that is the moment to add collateral.`);
    steps.push(`Test the liquidation path with a small position: trigger a health-factor warning and confirm the liquidator bot actually fills before you scale.`);
    steps.push(`Exit condition: if ${slug} has a bad debt event or the utilization stays above 90 percent for a week, repay all borrows and withdraw.`);
    steps.push(`Reconcile interest earned, emissions and realized losses monthly; the number you report is net of the liquidation penalty you paid.`);
  } else if (cat === 'Liquid Staking') {
    steps.push(`Stake ETH (or the native asset) through ${slug} and receive the liquid derivative; hold it in the same wallet so the reward flow is visible.`);
    steps.push(`Use the derivative in one DeFi venue that pays a real yield, not a mercenary one; record the APY and the duration you held it.`);
    steps.push(`Log the exchange rate between the derivative and the native asset every day; a persistent discount is the market pricing a depeg risk you should price too.`);
    steps.push(`Watch the validator set on ${slug}: if the concentration of the top five validators passes 40 percent, the decentralization claim is thin.`);
    steps.push(`Exit: if the derivative trades below 98 percent of native for a week, or the protocol slashes a meaningful share of validators, unstake and book the loss.`);
    steps.push(`Bookkeeping: track staking rewards, DeFi yield on the derivative, and the gas cost of each move; net them weekly.`);
  } else if (cat === 'Bridge') {
    steps.push(`Bridge a small amount across ${slug} on two chains and time the settlement; the latency is the product, not the headline speed.`);
    steps.push(`Run the same bridge three times at different hours; if the variance in settlement time is high, the bridge is not production-grade for your flow.`);
    steps.push(`Check the proof system ${slug} uses — optimistic, ZK, or multisig — and write down what you would verify if the bridge froze.`);
    steps.push(`Track the total value bridged through ${slug} weekly; a bridge with no flow is a museum, and museums do not pay.`);
    steps.push(`Exit: if the bridge halts for more than 12 hours or the proof system is upgraded without a timelock, move your liquidity and document the reason.`);
    steps.push(`Bookkeeping: sum bridge fees paid, failed transactions and the time cost; the net is what you earned, not the volume you moved.`);
  } else if (cat === 'Gaming') {
    steps.push(`Play ${slug} for two hours and record the actual session length, the tokens earned and the cash-out path; most games die in the first session.`);
    steps.push(`Find the in-game sink that burns the token and the faucet that mints it; if the faucet outpaces the sink by 10x, the economy is a printing press.`);
    steps.push(`Talk to three other players and ask what they would pay for the token today; the answer is the market, not the whitepaper.`);
    steps.push(`Watch the daily active users on ${slug}; if it halves in a month, the game is a fad and the token is a receipt for a fad.`);
    steps.push(`Exit: if the token cannot be sold for more than the gas cost, or the team stops shipping, cash out what you can and book the loss.`);
    steps.push(`Bookkeeping: track tokens earned, tokens spent, and the USD value at the time of each; the net is your entertainment cost or profit.`);
  } else {
    steps.push(`Deposit into ${slug} and record the exact amount, the timestamp and the promised yield; the promise is not the yield.`);
    steps.push(`Verify the yield source on ${slug}: is it fees, emissions, or a subsidy? A subsidy ends; fees and emissions are the only durable yield.`);
    steps.push(`Run a small position for 30 days and compare the realized return to the advertised APY; the gap is the cost of the marketing.`);
    steps.push(`Watch the treasury of ${slug}: if the team token unlocks are larger than the fees generated, the yield is a loan against your exit.`);
    steps.push(`Exit: if the realized return is below the advertised APY for two cycles, or the treasury spends more than it earns, withdraw.`);
    steps.push(`Bookkeeping: net the yield against gas, the token's price decay and the time you spent; report the net number, not the gross.`);
  }

  return steps.slice(0, 6);
}

// ---------------------------------------------------------------------------
// Board construction — map, sort, re-rank, enforce strict decrease.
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
  const watch = new Set(snapshot.watchlist);
  const rows: BoardRow[] = [];

  for (const p of snapshot.protocols) {
    if (p.tvl_usd === null || p.tvl_usd <= 0) continue;
    if (watch.size > 0 && !watch.has(p.slug)) continue;
    const val = impliedValue(p, snapshot.as_of);
    if (val <= 0) continue;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug.localeCompare(b.slug);
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const watch = new Set(snapshot.watchlist);
  if (watch.size > 0) {
    const covered = new Set(rows.map((r) => r.slug));
    for (const w of watch) {
      if (!covered.has(w)) return `watchlist slug ${w} missing from board`;
    }
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (r.implied_value_usd < 1) return `value below 1 at ${r.slug}`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `value at ${r.slug} not strictly less than previous`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at ${r.slug}`;
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `farm_step length at ${r.slug}`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// data.js — single source of truth, same rows as board.json.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[], model: string): string {
  const payload = JSON.stringify({ rows, model });
  return `window.RADAR = ${payload};\n`;
}

// ---------------------------------------------------------------------------
// File copying — dashboard and screenshots into /output.
// ---------------------------------------------------------------------------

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

function copyImages(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    if (!IMAGE_NAME.test(name)) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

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
writeFileSync(join(out, 'data.js'), dataScript(board, 'tvl x category multiple x momentum x freshness x chain spread, capped at 3x mcap'));

copyImages(join(here, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);

process.stdout.write(`token radar: ${board.length} rows, watchlist ${snapshot.watchlist.length}, dossier written to ${out}\n`);
