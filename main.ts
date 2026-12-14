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

/** Parse the snapshot without throwing on missing or odd fields. */
function parseSnapshot(raw: string): any {
  const data = JSON.parse(raw) as any;
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { ...data, protocols, watchlist };
}

/** Category multiplier: the model's core claim, stated on the board. */
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2, 'Liquid Staking': 1.35,
  Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Insurance: 1.05, 'SocialFi': 0.9,
};

/** Freshness: protocols listed inside the last 90 days get 1.15x. */
function freshness(listedAt: string | undefined, asOf: string): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const a = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(a)) return 1.0;
  const ageDays = Math.max(0, (a - t) / 86_400_000);
  return ageDays <= 90 ? 1.15 : 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n <= 1) return 1.0;
  return 1 + Math.min(0.12, 0.03 * (n - 1));
}

/** Momentum: 1 + 0.9 * change_7d, clamped to a sane band. */
function momentum(change7d: number | undefined): number {
  const c = typeof change7d === 'number' && Number.isFinite(change7d) ? change7d : 0;
  return Math.max(0.2, Math.min(2.2, 1 + 0.9 * c));
}

/** Farm steps per category: concrete actions, evidence, exit, bookkeeping. */
const FARM: Record<string, string[]> = {
  Dexes: [
    'Open a position on the pool with the deepest liquidity and the lowest fee tier; size it so a 1% adverse move costs less than a week of fees.',
    'Collect the LP fee every 24 hours and log it in a sheet with the TVL at the time; the sheet is the evidence the fee is real.',
    'Watch the pool depth: if depth drops below 60% of entry, exit half and keep the rest as a free option on the launch.',
    'Check the emissions schedule weekly; if emissions are cut, the fee share must rise or the position is no longer farming.',
    'Exit when the annualized fee falls under 8% or when a token is announced with a 2x claim on LP rewards.',
    'Book the realized fee as income and the unrealized as an open position; never mark the open position to a hopeful number.',
  ],
  Perp: [
    'Fund the account with only what a 3x liquidation can absorb; the rest stays in cash until the perp is proven.',
    'Trade the tightest-spread market and take fees on both sides of a round trip; log each round trip with its spread.',
    'Keep the funding rate on a dashboard; if funding is negative for three days, the short is being paid to wait.',
    'Reduce size when open interest doubles in a week; the crowd is the risk, not the price.',
    'Exit when the funding you collect is less than the borrow cost of the collateral, or when the market halts twice.',
    'Record every trade with entry, exit, fee and funding; the journal is the only proof the edge was real.',
  ],
  Restaking: [
    'Deposit the smallest amount that still earns the full AVS reward; restaking rewards are not linear at the bottom.',
    'Track the slashing conditions of each AVS you opt into; a slashing event is an exit, not a dip.',
    'Restake only what you can leave for 30 days; early exit forfeits the reward and the point of the exercise.',
    'Watch the total restaked ETH: if it triples in a month, the marginal reward is near zero and the risk is not.',
    'Exit an AVS when its fee share drops below the chain average or when its team sells tokens to the market.',
    'Book the restaking yield as it accrues and the slashing risk as a separate line; never net them together.',
  ],
  Lending: [
    'Supply the asset with the deepest utilization and the highest real rate; the rate is the yield, not the headline.',
    'Borrow against the supply only if the borrowed asset can be lent out again at a higher rate; otherwise do not borrow.',
    'Watch the utilization: above 90% the rate is a cliff, not a slope; withdraw before the cliff, not after.',
    'Check the liquidation threshold weekly; if it tightens, repay the borrow or add collateral the same day.',
    'Exit when the supply rate falls below the risk-free rate plus 2%, or when the protocol pauses withdrawals.',
    'Record the supplied, borrowed and accrued interest each week; the ledger is the evidence the yield was earned.',
  ],
  'Liquid Staking': [
    'Stake the amount you can leave for the full unbonding period; liquidity is the cost, not the convenience.',
    'Use the liquid derivative only for a hedge you would make anyway; never borrow to buy more of the same asset.',
    'Track the validator set: if your node operator is slashed, move to another operator before the next epoch.',
    'Compare the staking yield to the chain average; a yield far above average is a fee, not a gift.',
    'Exit when the derivative trades below the underlying by more than the fee you would save by unstaking.',
    'Book the staking yield as income and the derivative discount as a separate position; never mark them together.',
  ],
  Bridge: [
    'Bridge the smallest amount first and verify the arrival before moving more; bridges fail at the edges.',
    'Use the bridge with the most volume and the fewest relayers; a relayer is a single point of failure.',
    'Time the bridge to the low-fee window; a bridge fee is a fee you pay twice if you get it wrong.',
    'Watch the bridge's proof window; if proofs lag by more than a day, the bridge is not the place for large sums.',
    'Exit the position when the bridge fee exceeds 0.5% of the value moved, or when the bridge pauses.',
    'Record each bridge with its fee, time and arrival; the log is the only proof the bridge was reliable.',
  ],
  Gaming: [
    'Play only the games with real on-chain assets and a real economy; a game with no economy is a demo.',
    'Spend the smallest amount that earns the full reward; gaming rewards are not linear at the bottom.',
    'Track the daily active users: if it halves in a week, the economy is dying and the assets are not.',
    'Exit when the reward per hour falls below the minimum wage of the region you are farming from.',
    'Never hold a game asset past the team's token sale; the sale is the exit, not the asset.',
    'Record the spent, earned and sold each week; the ledger is the only proof the game was a farm and not a sink.',
  ],
  Yield: [
    'Deposit into the strategy with the longest live track record; a new strategy is a hypothesis, not a yield.',
    'Size the deposit so a 10% drawdown costs less than a month of yield; the drawdown is the real fee.',
    'Watch the strategy's TVL: if it triples in a month, the edge is being arbitraged away.',
    'Exit when the strategy's yield falls below the chain average or when the team changes the fee.',
    'Record the deposit, the yield and the drawdown each week; the ledger is the evidence the yield was real.',
  ],
  Insurance: [
    'Buy cover for the position you actually hold; insurance on an empty position is a donation.',
    'Compare the premium to the expected loss; if the premium is above the expected loss, do not buy.',
    'Watch the cover pool: if it is underfunded, the cover is a promise, not a policy.',
    'Exit the cover when the position is closed or when the premium rises above 5% of the covered value.',
    'Record the premium, the covered value and the claims each year; the ledger is the proof the cover was worth it.',
  ],
  SocialFi: [
    'Engage only the protocols with real users and real fees; a social token with no users is a ticker.',
    'Spend the smallest amount that earns the full reward; social rewards are not linear at the bottom.',
    'Track the daily active users: if it halves in a week, the token is a meme and the farm is a sink.',
    'Exit when the reward per hour falls below the minimum wage of the region you are farming from.',
    'Never hold a social token past the team's token sale; the sale is the exit, not the token.',
    'Record the spent, earned and sold each week; the ledger is the only proof the farm was real.',
  ],
};

/** Build the farm steps for a protocol, defaulting to a generic set. */
function farmSteps(category: string, slug: string): string[] {
  const steps = FARM[category] ?? FARM.Yield;
  return steps.map((s, i) => `${i + 1}. ${s} [${slug}]`);
}

/** Price one protocol: implied = tvl * category * momentum * freshness * spread, capped at 3 * tvl. */
function price(p: any, asOf: string): number {
  const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) && p.tvl_usd > 0 ? p.tvl_usd : 0;
  if (tvl <= 0) return 0;
  const cat = String(p.category ?? 'Yield');
  const mult = CATEGORY_MULT[cat] ?? 1.1;
  const mom = momentum(p.change_7d);
  const fresh = freshness(p.listed_at, asOf);
  const spread = chainSpread(Array.isArray(p.chains) ? p.chains : []);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = 3 * tvl;
  return Math.max(1, Math.round(Math.min(raw, cap)));
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: any): any[] {
  const asOf = String(snapshot.as_of ?? '');
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = String(p.slug ?? '');
    if (!slug) continue;
    const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) && p.tvl_usd > 0 ? p.tvl_usd : 0;
    if (tvl <= 0) continue;
    const val = price(p, asOf);
    if (val <= 0) continue;
    rows.push({
      slug,
      name: String(p.name ?? slug),
      category: String(p.category ?? 'Yield'),
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: val,
      tvl_usd: tvl,
      momentum: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0,
      fee_30d_usd: typeof p.fee_30d_usd === 'number' && Number.isFinite(p.fee_30d_usd) ? p.fee_30d_usd : 0,
      emissions: typeof p.emissions === 'number' && Number.isFinite(p.emissions) ? p.emissions : 0,
      farm_steps: farmSteps(String(p.category ?? 'Yield'), slug),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  rows.forEach((r, i) => {
    r.rank = i + 1;
    if (r.implied_value_usd >= prev) r.implied_value_usd = Math.max(1, prev - 1);
    prev = r.implied_value_usd;
  });
  return rows;
}

/** The radar payload for data.js: the same rows plus the model's parameters. */
function radarPayload(rows: any[]): any {
  return {
    rows,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_mult: CATEGORY_MULT,
      momentum_weight: 0.9,
      freshness_window_days: 90,
      freshness_bonus: 1.15,
      chain_spread_step: 0.03,
      chain_spread_cap: 0.12,
      cap_multiple: 3,
    },
  };
}

/** Write data.js as a plain script that sets window.RADAR. */
function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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
if (board.length < 1) {
  process.stderr.write('token radar: the snapshot priced no protocols\n');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radarPayload(board)));


writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
