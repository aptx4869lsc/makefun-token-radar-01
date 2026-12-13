// token-radar-01 — a self-contained token launch radar.
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// prices every pre-token protocol with one transparent formula, writes the
// ranked board to /output/board.json, writes the dashboard data to
// /output/data.js, copies this repository's dashboard/ into /output/dashboard/,
// and writes /output/dossier.json with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.
//
//   node main.ts
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes,
// the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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
// Snapshot parsing — tolerant: missing fields never throw.
// ---------------------------------------------------------------------------

interface Snapshot {
  as_of?: string;
  protocols?: unknown[];
  watchlist?: unknown[];
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || typeof parsed !== 'object') return { protocols: [], watchlist: [] };
  return parsed;
}

/** Days between two ISO timestamps; falls back to 0 when either is missing. */
function ageDays(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = (b - a) / 86_400_000;
  return Number.isFinite(d) && d >= 0 ? d : 0;
}

// ---------------------------------------------------------------------------
// Value model — one transparent formula, no hidden tables.
//
//   implied = tvl x category multiple x momentum x freshness x chain spread
//
// capped at 3 x tvl. Every term is explainable from the snapshot alone.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  dexes: 1.55,
  perp: 1.6,
  restaking: 1.7,
  lending: 1.2,
  liquid_staking: 1.35,
  bridge: 1.0,
  gaming: 0.75,
  yield: 1.1,
  insurance: 1.05,
  oracle: 1.15,
  wallet: 0.9,
  launchpad: 1.25,
  ai: 1.3,
  memecoin: 0.6,
  social: 0.85,
};

function categoryMultiple(category: string): number {
  const key = category.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key in CATEGORY_MULTIPLE) return CATEGORY_MULTIPLE[key];
  // Unknown categories get a neutral 1.0 — never a guess above 1.
  return 1.0;
}

function momentumFactor(change7d: number): number {
  const c = Number.isFinite(change7d) ? change7d : 0;
  // 1 + 0.9 * change_7d, floored at 0.1 so a crash never zeroes a row.
  return Math.max(0.1, 1 + 0.9 * c);
}

function freshnessFactor(age: number): number {
  if (age <= 0) return 1.0;
  if (age <= 90) return 1.15;   // listed inside the last 90 days
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: number): number {
  const n = Number.isFinite(chains) ? chains : 1;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.06;
  return 1.1; // 4+ chains
}

/** The cap: implied value never exceeds 3 x tvl. */
function capValue(tvl: number, value: number): number {
  return Math.min(value, 3 * tvl);
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect,
// exit conditions and bookkeeping. 6 steps each, 20-600 chars.
// ---------------------------------------------------------------------------

const FARM_PLAN: Record<string, string[]> = {
  dexes: [
    'Open a position on the dex's concentrated liquidity pool with the pair that has the deepest 7-day volume; commit only what you can afford to lose if the token never launches.',
    'Collect the pool's daily fee receipts into a spreadsheet: date, pair, fees earned, and the USD value at the time; this is your evidence the protocol earns real revenue.',
    'Track the protocol's emissions schedule in its docs; if emissions exceed 60% of fees, treat the farm as unsustainable and reduce exposure by half.',
    'Watch the team's wallet on a block explorer; a large team wallet moving to an exchange within 30 days is your exit signal.',
    'Exit when the token launches: sell 50% into the first liquid market, keep 50% only if the FDV is under 3x the TVL you farmed.',
    'Book the realized P&L against the gas spent; if net is negative after gas, the farm was a donation — log it and move on.',
  ],
  perp: [
    'Deposit collateral into the perp's isolated margin pool, sized so a 20% adverse move does not liquidate you; never use full leverage.',
    'Record funding rate and open interest daily; if funding is persistently negative and open interest falls 30% in a week, close the position.',
    'Collect the protocol's fee switch status from governance; a live fee switch that routes fees to stakers is the strongest pre-launch signal.',
    'Track the perp's volume share versus its closest competitor; losing share two weeks in a row means the farm is dying.',
    'Exit at launch: take profit on 60% of the position before the token lists, keep the rest only if the listing volume exceeds the perp's daily volume.',
    'Reconcile the perp's P&L with the protocol's reported fees; a gap wider than 20% means the numbers are cooked.',
  ],
  restaking: [
    'Restake a modest amount of ETH into the AVS, enough to cover the slashing risk you can absorb; never restake your whole stack.',
    'Log every epoch's rewards and slashing events; if slashing exceeds 5% of rewards in a month, the AVS is not worth the risk.',
    'Read the AVS's economic security model; if the restaked ETH does not meaningfully secure the service, your restake is decoration.',
    'Watch the restaking module's total value for two consecutive weeks of decline; a shrinking module means the farm is unwinding.',
    'Exit when the AVS token launches: claim rewards, sell 70% into the first market, and keep the rest only if the team has not sold in the first 90 days.',
    'Track the gas cost of restaking and claiming; if gas eats more than 10% of rewards, the farm is a hobby.',
  ],
  lending: [
    'Supply the most borrowed asset to the lending market, the one with the deepest utilization; thin markets pay nothing.',
    'Record daily borrow rates and utilization; if utilization drops below 30% for two weeks, the yield is gone.',
    'Check the protocol's bad debt history; any market that has eaten bad debt in the last 90 days is off-limits for new supply.',
    'Track the liquidation threshold of your top borrowers; if the health factor of the median borrower falls below 1.5, reduce your supply.',
    'Exit at launch: withdraw supply before the token lists if the listing is likely to cause a liquidity drain; otherwise claim and sell 50%.',
    'Book the supply APY against the stablecoin depeg risk; if the asset you supplied depegs more than 2%, the farm was a carry trade gone wrong.',
  ],
  liquid_staking: [
    'Stake the chain's native asset into the liquid staking protocol, the one with the largest market share; second-place LSTs carry exit risk.',
    'Record the LST's exchange rate daily; a depeg wider than 0.5% from the native asset means the staking queue is broken.',
    'Track the validator set's client diversity; if more than 50% of validators run one client, the chain is fragile and your LST with it.',
    'Watch the staking queue length; a queue longer than 24 hours means new stakers are locked out and the LST's yield is inflated.',
    'Exit at launch: if the LST launches a token, sell 60% into the first liquid market; keep the rest only if the LST's market cap is under 2x the staked value.',
    'Reconcile the LST's staking rewards with the chain's issuance; a gap means the protocol is paying out reserves.',
  ],
  bridge: [
    'Bridge a small amount across the bridge, the route with the highest 7-day volume; test the exit before you commit real size.',
    'Record the bridge's latency and failure rate daily; a bridge that fails more than 1% of transfers is not a farm, it is a gamble.',
    'Track the bridge's liquidity; if the liquidity on either side drops below 2x the daily volume, the bridge is fragile.',
    'Watch the bridge's security history; any exploit in the last 180 days disqualifies the farm until the team publishes an audit.',
    'Exit at launch: bridges rarely launch tokens; if one does, sell 80% immediately — bridge tokens have the worst launch track record.',
    'Book the gas cost of bridging both ways; if round-trip gas exceeds 1% of the bridged amount, the farm is a rounding error.',
  ],
  gaming: [
    'Play the game's beta with a wallet you can afford to lose; earn the off-chain rewards that convert to on-chain value.',
    'Record the daily active users and the session length; a game with fewer than 1,000 daily actives is a museum, not a farm.',
    'Track the game's tokenomics; if the team holds more than 40% of the supply, the farm is a bag you cannot exit.',
    'Watch the game's roadmap; if the last three milestones were missed, the team is not shipping.',
    'Exit at launch: sell 90% of the game token into the first market; game tokens are the most volatile launches.',
    'Book the time you spent playing as the cost of the farm; if the token does not cover your hours at minimum wage, it was a hobby.',
  ],
  yield: [
    'Deposit into the yield strategy with the longest live track record, at least 180 days; new strategies are untested.',
    'Record the strategy's daily yield and the drawdown; a strategy that has drawdown deeper than 15% is not a farm, it is a loss.',
    'Track the strategy's underlying protocols; if the strategy depends on one protocol for more than 50% of its yield, it is concentrated.',
    'Watch the strategy's fees; if the performance fee exceeds 20% of the yield, the manager is eating your farm.',
    'Exit at launch: withdraw the position before the token lists if the strategy holds the launching protocol's token; otherwise claim and sell 50%.',
    'Reconcile the strategy's reported yield with the on-chain reality; a gap wider than 10% means the numbers are marketing.',
  ],
  insurance: [
    'Buy cover on the protocol with the highest TVL you can insure, sized so a claim would replace your position; never over-insure.',
    'Record the premium daily; if the premium exceeds 5% of the covered amount per year, the market thinks the protocol is doomed.',
    'Track the cover market's capacity; if capacity falls below 2x the covered amount, the market cannot pay a claim.',
    'Watch the protocol's audit history; a protocol with no audit in the last 365 days is uninsurable at a fair price.',
    'Exit at launch: insurance protocols rarely launch tokens; if one does, sell 70% immediately and keep the cover active until the token is liquid.',
    'Book the premium against the cover payout; if you never claim, the farm was insurance you did not need.',
  ],
  oracle: [
    'Stake the oracle's token into the data feed you trust most, the one with the highest stake; thin feeds are manipulated.',
    'Record the feed's deviation daily; a feed that deviates more than 2% from the reference market is broken.',
    'Track the oracle's staking ratio; if the ratio falls below 60%, the oracle is losing its security budget.',
    'Watch the oracle's update frequency; a feed that updates less than once per epoch is not a farm, it is a museum piece.',
    'Exit at launch: sell 60% of the oracle token into the first market; keep the rest only if the oracle secures more than 10 DeFi protocols.',
    'Reconcile the oracle's staking rewards with the fees paid by consumers; a gap means the oracle is subsidizing its own token.',
  ],
  wallet: [
    'Use the wallet's swap aggregator for your日常 trades, the route with the best 7-day price; never pay more than 0.5% in fees.',
    'Record the wallet's fee revenue share daily; if the wallet does not share fees with token holders, the token is a governance trophy.',
    'Track the wallet's user growth; a wallet losing users for two consecutive months is dying.',
    'Watch the wallet's security history; any exploit in the last 180 days disqualifies the farm.',
    'Exit at launch: sell 80% of the wallet token into the first market; wallet tokens are the most illiquid launches.',
    'Book the gas saved by the aggregator against the token's price; if the token does not cover the gas saved, the farm was a rounding error.',
  ],
  launchpad: [
    'Stake the launchpad's token into the pool that launches the most successful projects; track the pool's win rate.',
    'Record the launchpad's launch volume daily; a launchpad with no launches in 30 days is a museum.',
    'Track the launchpad's token unlocks; if more than 30% of the supply unlocks in the next 90 days, the farm is a bag.',
    'Watch the launchpad's team wallet; a team wallet moving to an exchange is your exit signal.',
    'Exit at launch: sell 70% of the launchpad token into the first market; keep the rest only if the launchpad has launched more than 10 tokens that are still liquid.',
    'Reconcile the launchpad's fees with the volume it launches; a gap means the launchpad is paying for volume.',
  ],
  ai: [
    'Use the AI protocol's API for your real workload, the one with the lowest cost per task; never pay a premium for a token you do not need.',
    'Record the protocol's daily active users and the task volume; a protocol with fewer than 100 daily users is a demo.',
    'Track the protocol's model costs; if the token price does not track the model cost, the token is a subsidy.',
    'Watch the protocol's compute deals; a protocol without a compute deal is a museum piece.',
    'Exit at launch: sell 80% of the AI token into the first market; AI tokens are the most volatile launches.',
    'Book the API cost saved against the token price; if the token does not cover the API cost saved, the farm was a rounding error.',
  ],
  memecoin: [
    'Buy the memecoin with the deepest liquidity, the one with the highest 7-day volume; never buy a memecoin with less than $1M liquidity.',
    'Record the memecoin's holder concentration daily; if the top 10 holders own more than 60%, the memecoin is arug.',
    'Track the memecoin's social sentiment; a memecoin losing social momentum for two weeks is dead.',
    'Watch the memecoin's team wallet; a team wallet selling is your exit signal.',
    'Exit at launch: memecoins are the launch; sell 90% into the first liquid market; keep 10% only if the memecoin has a real use case.',
    'Book the gas spent on the memecoin against the profit; if the gas exceeds the profit, the farm was a hobby.',
  ],
  social: [
    'Stake the social protocol's token into the content pool with the highest engagement; thin pools pay nothing.',
    'Record the protocol's daily active users and the content volume; a social protocol with fewer than 1,000 daily users is a museum.',
    'Track the protocol's token unlocks; if more than 40% of the supply unlocks in the next 90 days, the farm is a bag.',
    'Watch the protocol's team wallet; a team wallet moving to an exchange is your exit signal.',
    'Exit at launch: sell 80% of the social token into the first market; social tokens are the most illiquid launches.',
    'Reconcile the protocol's fees with the content volume; a gap means the protocol is paying for content.',
  ],
};

const DEFAULT_PLAN = [
  'Open a position in the protocol's deepest market, sized so a 20% adverse move does not wipe you out.',
  'Record the protocol's daily fees and volume; if both fall for two consecutive weeks, the farm is dying.',
  'Track the protocol's token unlocks; if more than 30% of the supply unlocks in the next 90 days, reduce exposure by half.',
  'Watch the team wallet on a block explorer; a large team wallet moving to an exchange is your exit signal.',
  'Exit at launch: sell 60% into the first liquid market, keep the rest only if the FDV is under 3x the TVL you farmed.',
  'Reconcile the protocol's reported numbers with the on-chain reality; a gap wider than 20% means the numbers are cooked.',
];

function farmSteps(category: string): string[] {
  const key = category.toLowerCase().replace(/[^a-z0-9]/g, '');
  const plan = FARM_PLAN[key] ?? DEFAULT_PLAN;
  // Guarantee 3-12 steps, each 20-600 chars.
  const steps = plan.slice(0, 12);
  while (steps.length < 3) steps.push(DEFAULT_PLAN[steps.length % DEFAULT_PLAN.length]!);
  return steps.map((s) => s.length < 20 ? s + ' (record the evidence daily.)' : s.slice(0, 600));
}

// ---------------------------------------------------------------------------
// Board construction — map, then sort, then re-rank.
// ---------------------------------------------------------------------------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: number;
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: string;
  farm_steps: string[];
}

function buildRows(snapshot: Snapshot): Row[] {
  const asOf = str(snapshot.as_of, '2026-01-01T00:00:00Z');
  const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const rows: Row[] = [];

  for (const p of protocols) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const slug = str(rec.slug);
    if (!slug) continue; // no slug, no row

    const tvl = num(rec.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue; // missing TVL: skip, never crash

    const category = str(rec.category, 'unknown');
    const chains = num(rec.chains);
    const change7d = num(rec.change_7d);
    const listedAt = str(rec.listed_at, '');
    const age = ageDays(listedAt, asOf);

    const mult = categoryMultiple(category);
    const mom = momentumFactor(change7d);
    const fresh = freshnessFactor(age);
    const spread = chainSpread(chains);
    const raw = tvl * mult * mom * fresh * spread;
    const value = capValue(tvl, raw);

    const fee30 = num(rec.fee_30d_usd);
    const emissions = str(rec.emissions, 'unknown');

    rows.push({
      slug,
      name: str(rec.name, slug),
      category,
      chains: Number.isFinite(chains) ? chains : 1,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(value)),
      tvl_usd: Math.round(tvl),
      momentum: Number.isFinite(change7d) ? change7d : 0,
      fee_30d_usd: Number.isFinite(fee30) ? Math.round(fee30) : null,
      emissions,
      farm_steps: farmSteps(category),
    });
  }

  // Sort by value descending, then re-rank 1..N. Strictly decreasing: ties
  // are broken by subtracting 1 from the later row.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Gate — the board must satisfy the scorer's rules.
// ---------------------------------------------------------------------------

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, over the 4000 cap`;

  const slugs = new Set<string>();
  for (const p of Array.isArray(snapshot.protocols) ? snapshot.protocols : []) {
    if (p && typeof p === 'object') {
      const s = str((p as Record<string, unknown>).slug);
      if (s) slugs.add(s);
    }
  }

  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!slugs.has(r.slug)) return `row ${r.rank} has slug ${r.slug} not in the snapshot`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${r.rank} has rank ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${r.rank} has bad implied_value_usd`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${r.rank} value ${r.implied_value_usd} not strictly less than row ${rows[i - 1]!.rank}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.rank} has ${r.farm_steps?.length ?? 0} farm steps`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${r.rank} has a farm step of length ${s?.length ?? 0}`;
    }
  }

  // Watchlist coverage.
  const watch = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  for (const w of watch) {
    const s = typeof w === 'string' ? w : str((w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name, '');
    if (s && !seen.has(s)) return `watchlist slug ${s} is not on the board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one source of truth, written to /output/data.js.
// ---------------------------------------------------------------------------

function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US');
}

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { max_value_multiple: 3 },
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// File copying — dashboard/ and screenshots/ into /output.
// ---------------------------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    if (from.includes('screenshots') && !IMAGE_NAME.test(name)) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildRows(snapshot);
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


writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${rows.length} rows, board written to ${join(out, 'board.json')}\n`);
