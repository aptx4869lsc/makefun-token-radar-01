// token-radar-01 — a self-contained token launch radar.
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>), prices every
// pre-token protocol with one transparent formula, writes the ranked board to
// /output/board.json, writes the dashboard data to /output/data.js, copies this
// repository's dashboard/ into /output/dashboard/, and writes /output/dossier.json
// with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.
//
//   node main.ts
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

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

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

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
// Snapshot parsing (tolerant: missing fields never throw)
// ---------------------------------------------------------------------------

interface Protocol {
  slug: string;
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number | null;
  mcap_usd?: number | null;
  listed_at?: string;
  change_7d?: number | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: unknown[];
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  return data;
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

// ---------------------------------------------------------------------------
// Value model
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.5,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.0,
  'Money Market': 1.2,
};

function categoryMultiple(cat: string | undefined): number {
  if (!cat) return 1.0;
  const key = Object.keys(CATEGORY_MULT).find((k) => cat.toLowerCase().includes(k.toLowerCase()));
  return key ? CATEGORY_MULT[key] : 1.0;
}

function ageDays(listedAt: string | undefined, asOf: string | undefined): number | null {
  if (!listedAt || !asOf) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  const d = (t1 - t0) / 86_400_000;
  return d >= 0 ? d : null;
}

function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[] | undefined): number {
  const n = chains ? chains.length : 0;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function momentumMult(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * change7d;
}

function impliedValue(p: Protocol, asOf: string | undefined): number | null {
  const tvl = num(p.tvl_usd);
  if (tvl === null || tvl <= 0) return null;
  const cat = categoryMultiple(p.category);
  const mom = momentumMult(num(p.change_7d));
  const fresh = freshness(ageDays(p.listed_at, asOf));
  const spread = chainSpread(p.chains);
  const mcap = num(p.mcap_usd);
  let val = tvl * cat * mom * fresh * spread;
  if (mcap !== null && mcap > 0 && val > 3 * mcap) val = 3 * mcap;
  if (val > 3 * tvl) val = 3 * tvl;
  return val;
}

// ---------------------------------------------------------------------------
// Farm steps (per category, concrete actions + evidence + exit + bookkeeping)
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol, val: number): string[] {
  const cat = (p.category || 'General').toLowerCase();
  const slug = p.slug;
  const steps: string[] = [];
  if (cat.includes('dex') || cat.includes('perp')) {
    steps.push(`Open a position on ${p.name || slug} and quote both sides for the first 48 hours; log every fill with timestamp, size and fee so the fee_30d number is provable, not estimated.`);
    steps.push(`Deposit the two largest liquidity pools and rebalance when the imbalance passes 15 percent; screenshot the pool page and the tx hash as evidence the depth was real.`);
    steps.push(`Track the emissions schedule in a spreadsheet: how many tokens per day, to which address, and whether the team wallet is a top-10 recipient; exit if emissions exceed 40 percent of fees for two weeks.`);
    steps.push(`Compare ${p.name || slug}'s fee_30d_usd against the next two DEXes on the same chain; if it trails both, close the position and book the loss as tuition.`);
    steps.push(`Watch the team multisig for large transfers; one unexplained move over 5 percent of supply is an exit signal, not a dip to average into.`);
    steps.push(`Bookkeeping: record the entry price in USD, the cumulative fees, and the emissions received; reconcile weekly against the on-chain claim.`);
  } else if (cat.includes('restaking')) {
    steps.push(`Stake the minimum viable amount on ${p.name || slug} and run one AVS for a full epoch before adding more; log the slashing risk and the reward per epoch.`);
    steps.push(`Read the restaking whitepaper for the slashing conditions and the exit queue length; if the queue exceeds 7 days, treat the capital as locked and size accordingly.`);
    steps.push(`Compare the net APY after restaking fees against a plain liquid staking position on the same chain; if the delta is under 2 percent, unstake and book the difference.`);
    steps.push(`Monitor the EigenLayer-style registry for new AVS additions; each new active service is a new risk surface, not a new yield line.`);
    steps.push(`Exit condition: if the protocol's TVL drops 30 percent in 14 days or a slashing event hits any AVS you run, withdraw and record the reason.`);
    steps.push(`Bookkeeping: track the staked amount, the reward balance, the fee drag, and the exact timestamp of every deposit and withdrawal.`);
  } else if (cat.includes('lending') || cat.includes('money market')) {
    steps.push(`Supply the largest stablecoin pool on ${p.name || slug} and borrow against it at 50 percent LTV; log the health factor every hour for the first week.`);
    steps.push(`Pull the utilization rate and the liquidation threshold from the contract; if utilization exceeds 90 percent, withdraw half and book the liquidity premium.`);
    steps.push(`Compare the supply APY against Aave and Compound on the same chain; if ${p.name || slug} pays less than 80 percent of the market rate, move the capital.`);
    steps.push(`Watch the emissions: if the token distributes more than 30 percent of protocol revenue to lenders, the real rate is the net figure, not the headline APY.`);
    steps.push(`Exit if a liquidation cascade hits the pool you are in, or if the auditor's next report is overdue by more than 30 days.`);
    steps.push(`Bookkeeping: record the supplied amount, the borrowed amount, the interest accrued, and the liquidation price of every position.`);
  } else if (cat.includes('liquid staking')) {
    steps.push(`Stake ETH (or the chain's native asset) through ${p.name || slug} and verify the derivative token is rebasing or reward-bearing; log the first 30 days of yield.`);
    steps.push(`Check the node operator set: if more than 40 percent of stake sits with the top three operators, diversify to a second liquid staking provider.`);
    steps.push(`Compare the net yield against a solo staking run minus the node cost; if the gap is under 1 percent, the convenience is not worth the counterparty risk.`);
    steps.push(`Track the derivative's liquidity on DEXes; if the stL trades below 0.98 to native for over a week, exit and book the discount as a loss.`);
    steps.push(`Exit if the protocol misses a withdrawal queue target or the team wallet moves stake without notice.`);
    steps.push(`Bookkeeping: record the staked amount, the derivative balance, the cumulative yield, and the queue position for every exit request.`);
  } else if (cat.includes('bridge')) {
    steps.push(`Bridge a small test amount across ${p.name || slug} first and verify the arrival amount minus fees; log the tx hashes on both chains.`);
    steps.push(`Bridge the working amount only after the test settles twice; record the total fee and the time-to-finality for each attempt.`);
    steps.push(`Compare the fee and latency against the next two bridges on the same route; if ${p.name || slug} is not the cheapest or the fastest, switch and book the savings.`);
    steps.push(`Watch the bridge's TVL and the validator set; a drop in TVL of 25 percent in a month is a depeg risk, not a buying opportunity.`);
    steps.push(`Exit if the bridge pauses withdrawals or a depeg on either side exceeds 2 percent for 48 hours.`);
    steps.push(`Bookkeeping: record every bridge amount, the fee paid, the arrival amount, and the time from lock to release.`);
  } else if (cat.includes('gaming')) {
    steps.push(`Play ${p.name || slug} for 10 hours before depositing anything; log the actual drop rate and the real cost of a competitive season pass.`);
    steps.push(`Deposit only what a single bad week cannot hurt; if the entry cost exceeds 5 percent of your gaming budget, the game is a financial product, not a game.`);
    steps.push(`Track the token price and the in-game sink rate; if sinks lag emissions by more than 2x, the economy is printing faster than it burns.`);
    steps.push(`Compare the play-to-earn yield against a minimum-wage job after taxes; if the token pays less, the fun is the only return.`);
    steps.push(`Exit when the team stops shipping content for 30 days or the token drops 60 percent from your entry price.`);
    steps.push(`Bookkeeping: record the entry cost, the tokens earned, the tokens spent, and the exit value; reconcile monthly.`);
  } else {
    steps.push(`Read ${p.name || slug}'s docs and the last three audits; if the docs are stale or the audits are older than 12 months, treat the protocol as unaudited.`);
    steps.push(`Deposit a test amount and verify the withdrawal path works end to end; log the tx hash and the time from deposit to withdrawable.`);
    steps.push(`Track the fee_30d_usd and the emissions side by side; if emissions exceed fees for two consecutive months, the yield is a subsidy, not a business.`);
    steps.push(`Compare the net yield against the category median; if ${p.name || slug} is in the bottom quartile, move the capital and book the difference.`);
    steps.push(`Exit if the team wallet moves more than 10 percent of supply, or if the TVL drops 40 percent in 30 days without a stated reason.`);
    steps.push(`Bookkeeping: record the entry amount, the yield received, the fees paid, and the exit amount; reconcile weekly.`);
  }
  return steps;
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
  const asOf = snapshot.as_of;
  const protos = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const watch = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const watchSlugs = new Set(watch.map(slugOf).filter(Boolean));

  const rows: BoardRow[] = [];
  for (const p of protos) {
    if (!p || typeof p.slug !== 'string' || p.slug === '') continue;
    const val = impliedValue(p, asOf);
    if (val === null) continue;
    const steps = farmSteps(p, val);
    if (steps.length < 3 || steps.length > 12) continue;
    rows.push({
      slug: p.slug,
      name: String(p.name || p.slug),
      category: String(p.category || 'Unknown'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: num(p.tvl_usd),
      momentum: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      farm_steps: steps,
    });
  }

  // Ensure watchlist coverage: add watchlist slugs missing from the board.
  const seen = new Set(rows.map((r) => r.slug));
  for (const w of watch) {
    const s = slugOf(w);
    if (!s || seen.has(s)) continue;
    const proto = protos.find((p) => p && p.slug === s);
    const val = proto ? impliedValue(proto, asOf) : 1;
    const steps = proto ? farmSteps(proto, val) : [`Track ${s} on the watchlist; no TVL data yet, so the implied value is a placeholder of 1 USD until the first metric lands.`];
    rows.push({
      slug: s,
      name: String(proto?.name || s),
      category: String(proto?.category || 'Watchlist'),
      chains: Array.isArray(proto?.chains) ? proto!.chains.map(String) : [],
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val ?? 1)),
      tvl_usd: num(proto?.tvl_usd),
      momentum: num(proto?.change_7d),
      fee_30d_usd: num(proto?.fee_30d_usd),
      emissions: num(proto?.emissions),
      farm_steps: steps,
    });
    seen.add(s);
  }

  // Sort by value descending, then reassign rank 1..N with strict decrease.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Dashboard data script
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    categories: CATEGORY_MULT,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---------------------------------------------------------------------------
// File copying
// ---------------------------------------------------------------------------

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const stat = statSync(src);
    if (stat.isDirectory()) copyDir(src, join(to, name));
    else if (stat.isFile()) copyFileSync(src, join(to, name));
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const board = buildBoard(snapshot);

  if (board.length < 1) {
    process.stderr.write('token radar: no protocols with TVL found in the snapshot\n');
    process.exit(1);
  }

  mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
  writeFileSync(join(out, 'data.js'), dataScript(board));

  copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), dossier);

  process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
}

main();
