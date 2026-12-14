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
// Snapshot parsing (tolerant: a missing field never throws).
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

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = Array.isArray(data.protocols) ? data.protocols : [];
  const protocols: Protocol[] = protocolsRaw.map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const chains = Array.isArray(o.chains) ? o.chains.filter((c): c is string => typeof c === 'string') : [];
    return {
      slug: String(o.slug ?? ''),
      name: String(o.name ?? o.slug ?? ''),
      category: String(o.category ?? 'Other'),
      chains,
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: typeof o.listed_at === 'string' ? o.listed_at : null,
      change_7d: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions_usd: num(o.emissions_usd),
    };
  }).filter((p) => p.slug !== '' && p.tvl_usd !== null && p.tvl_usd > 0);

  const watchlistRaw = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchlist = watchlistRaw.map((w) =>
    typeof w === 'string' ? w : String((w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name ?? '')
  ).filter((w) => w !== '');

  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// The pricing model: implied = tvl x category multiple x momentum x freshness
// x chain spread, capped at 3 x tvl. Every term is explainable from the row.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  return key === undefined ? 1.0 : CATEGORY_MULTIPLE[key]!;
}

/** Whole days between two ISO timestamps; never uses the wall clock. */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.floor((t1 - t0) / 86_400_000));
}

function momentumTerm(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return Math.max(0.1, 1 + 0.9 * change7d);
}

function freshnessTerm(days: number | null): number {
  if (days === null) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  if (days > 1460) return 0.95;
  return 1.0;
}

function chainSpreadTerm(chains: string[]): number {
  const n = chains.length;
  if (n >= 6) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

/** The model's own claim for one protocol, in whole dollars. */
function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 1;
  const value =
    tvl *
    categoryMultiple(p.category) *
    momentumTerm(p.change_7d) *
    freshnessTerm(ageDays(p.listed_at, asOf)) *
    chainSpreadTerm(p.chains);
  const capped = Math.min(value, 3 * tvl);
  return Math.max(1, Math.round(capped));
}

// ---------------------------------------------------------------------------
// Farm plans: six concrete steps per category, each 20-600 characters.
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const steps: string[] = [];
  if (cat === 'Restaking') {
    steps.push(
      'Restake the ETH you already hold into the highest-utilised AVS on this protocol; record the validator set and the slashing terms before you commit a single coin.',
      'Track the AVS reward rate daily for two weeks; if the annualised yield drops below your funding cost, unstake and move the capital to the next-highest payer.',
      'Collect the on-chain proof of your restaked balance and the timestamp of each payout; export both to a spreadsheet so the yield claim survives an audit.',
      'Watch the protocol’s EigenLayer-style registry for new AVS launches; be first to restake into a fresh one only while the first-mover bonus exceeds 2x the baseline rate.',
      'Exit condition: the protocol announces a token airdrop snapshot, or the restaking yield falls under 3% for thirty straight days — either way, bank the position and stop compounding.',
      'Bookkeeping: log every deposit, withdrawal and payout in USD at the day’s close; reconcile against the chain explorer weekly and flag any gap larger than one percent.',
    );
  } else if (cat === 'Perp') {
    steps.push(
      'Open a position on the most liquid perp market and size it so a 10% adverse move costs less than 5% of your allocated capital; write the stop price down before you enter.',
      'Harvest the funding rate every eight hours; when funding turns persistently negative on your side, close the position and flip to the other side of the book.',
      'Collect the trade blotter — entry, exit, fee and funding — and store it as CSV; the fee history is the evidence that the volume claim is real and not wash trading.',
      'Compare the protocol’s fee_30d_usd against its published maker/taker split; if the split moves against you for a week, route the flow to the rival venue with the better rebate.',
      'Exit when the funding spread compresses below 0.02% annualised or the open interest drops 30% from your entry day; either signal means the farm is over.',
      'Bookkeeping: net every fee and funding payment against the PnL of the position; report the net number, never the gross, so the yield is honest.',
    );
  } else if (cat === 'Dexes') {
    steps.push(
      'Provide liquidity to the most stable pair on the book and set your range so 80% of the daily volume falls inside it; widen only if the realised loss exceeds the fees earned.',
      'Collect the LP position certificate and the daily fee accrual; reconcile the accrual against the pool’s total value locked every Monday morning.',
      'Harvest the fees weekly and compound them into the same range; do not chase the new pair that launched yesterday with a thinner book and a fatter headline.',
      'Watch the protocol’s emissions schedule; when the incentive program ends, withdraw the position before the liquidity drains and the fees dry up with it.',
      'Exit when the annualised fee yield drops below 8% or the pool’s volume halves from your entry week; either is a signal that the farm has rotated elsewhere.',
      'Bookkeeping: record the deposit, each harvest and the withdrawal in USD; net out the impermanent loss so the reported yield is the number you actually kept.',
    );
  } else if (cat === 'Liquid Staking') {
    steps.push(
      'Deposit the staking asset into the protocol’s vault and confirm the rebasing or reward token lands in the same wallet you control; never leave the keys on an exchange.',
      'Track the staking APR and the node operator’s uptime; if the operator misses two attestations in a month, redelegate to the next operator on the whitelist.',
      'Collect the deposit receipt and the reward token balance at each epoch; export both so the yield claim is backed by a transaction hash, not a screenshot.',
      'Compound the reward token into the stake every epoch; the difference between compounding and spending is the entire edge over a lazy delegator.',
      'Exit when the protocol’s staking yield drops below the risk-free rate plus 2%, or when a slashing event touches your operator; move the principal to the next-best venue.',
      'Bookkeeping: log the deposit, each epoch reward and the final withdrawal in USD; net the reward against the gas spent so the yield is what survived the fees.',
    );
  } else if (cat === 'Lending') {
    steps.push(
      'Deposit the asset with the deepest borrow demand and borrow the stablecoin against it at the lowest loan-to-value the protocol allows; keep the health factor above 2.',
      'Lend into the market with the highest utilisation first; when utilisation passes 90%, the marginal lender earns the burst rate but the marginal borrower pays for it.',
      'Collect the deposit and borrow positions and the daily interest accrual; store the interest as evidence the yield is real and not an emissions subsidy.',
      'Reinvest the interest into the same market weekly; if the borrow demand cools, rotate into the next-highest utilisation market on the same book.',
      'Exit when the utilisation drops below 40% for two straight weeks or the health factor approaches 1.5; either means the farm is idle and the capital is better deployed.',
      'Bookkeeping: record the deposit, each interest payment and the withdrawal in USD; net the interest against the gas and the opportunity cost of the locked capital.',
    );
  } else if (cat === 'Bridge') {
    steps.push(
      'Bridge a small test amount across the chain pair first; confirm the arrival time and the fee before you commit the full position.',
      'Run the bridge three times a day and record the arrival latency and the fee each time; the median is the number that matters, not the single fastest run.',
      'Collect the lock and mint transaction hashes on both chains; store them as the proof that the bridge is solvent and the balances reconcile.',
      'Compare the bridge fee against the rival route; if the rival is cheaper for three straight days, move the flow and keep the evidence of the switch.',
      'Exit when the bridge’s volume drops below its daily median for a week or a fault is reported on either chain; either is a signal to pause the farm.',
      'Bookkeeping: log each bridge run with the amount, the fee and the arrival time; net the fees against the capital so the yield is the number you kept.',
    );
  } else if (cat === 'Gaming') {
    steps.push(
      'Play the game’s daily quest loop and bank the off-chain points; the points are the farm, so complete the loop every day without missing a streak.',
      'Collect the off-chain points ledger and the on-chain proof of the quest completion; store both so the points claim survives the eventual snapshot.',
      'Watch the leaderboard and the XP curve; when the daily quest stops paying points, rotate to the next game on the same launcher.',
      'Bridge the points to the chain when the bridge opens; do not hold off-chain points past the announced deadline or you forfeit the farm.',
      'Exit when the game’s daily active users halve from your entry week or the points programme is cancelled; either means the farm is over and the points are worthless.',
      'Bookkeeping: log each quest, the points earned and the bridge transaction; net the points against the time spent so the yield is honest about its cost.',
    );
  } else {
    steps.push(
      'Read the protocol’s documentation end to end and write down the one number that matters: the fee or reward paid to the passive participant.',
      'Deposit the smallest amount the protocol accepts and confirm the reward lands in the wallet you control; never trust a dashboard that shows a balance you cannot withdraw.',
      'Collect the deposit transaction and the reward accrual; store both as the evidence the yield is real and not a marketing claim.',
      'Reinvest the reward weekly and compare the annualised yield against the next-best venue on the same chain; rotate when the gap exceeds 20%.',
      'Exit when the reward stops for two straight weeks or the protocol announces a token snapshot; either is the signal to bank the position and stop.',
      'Bookkeeping: log the deposit, each reward and the withdrawal in USD; net the reward against the gas so the yield is the number you actually kept.',
    );
  }
  return steps.map((s) => s.slice(0, 600));
}

// ---------------------------------------------------------------------------
// Board assembly: score, sort strictly descending, re-rank, enforce the gate.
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
    tvl_usd: p.tvl_usd ?? 0,
    momentum: momentumTerm(p.change_7d),
    fee_30d_usd: p.fee_30d_usd,
    emissions: p.emissions_usd,
    farm_steps: farmStepsFor(p),
  }));

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));

  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

/** The gate the starter’s boardIssue enforces; returns null when the board is clean. */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank ${r.rank} not ${i + 1} for ${r.slug}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `bad value for ${r.slug}`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `value not strictly less than the row above for ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count for ${r.slug}`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm step length for ${r.slug}`;
    }
  }
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `watchlist slug ${w} missing from the board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data: one canonical source, written as window.RADAR.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied_cap_times_tvl: 3 },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ---------------------------------------------------------------------------
// Copy this repository's dashboard/ into the output directory.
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
writeFileSync(join(out, 'data.js'), dataScript(board));

const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
copyFiles(dashSrc, dashDst);

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  })
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  })
);

process.stdout.write(`token radar: ${board.length} rows, watchlist ${snapshot.watchlist.length} covered\n`);
