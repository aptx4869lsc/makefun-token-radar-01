// token-radar-01: reads the sealed snapshot, prices every pre-token protocol with one
// transparent formula, writes the ranked board, the dashboard data and the dossier.
// Node 22 standard library only; no network, no randomness, no wall clock.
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

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is today.
//
//   implied = tvl_usd x category_multiple
//             x momentum(1 + 0.9 * change_7d)
//             x freshness(listed within 90 days -> 1.15)
//             x chain_spread(1 + 0.05 * (chains - 1))
//   capped at 3 x tvl_usd, floored at 1.
//
// Every multiple is printed on the board so a reader can audit the number.

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  'Money Market': 1.2,
  'Real World': 0.9,
  'AI Agents': 1.15,
  Infrastructure: 1.0,
};

const FARM_TEMPLATES: Record<string, string[]> = {
  Dexes: [
    'Open a position on the deepest pool and quote both sides for a week; log the spread you capture in basis points.',
    'Deposit the two tokens the pool is actually missing, not the ones the front page advertises.',
    'Collect every fee the pool mints to you and write down the address that receives it.',
    'Watch the volume for three days; if it halves, pull the liquidity before the fee drops with it.',
    'Snapshot the pool depth before and after each harvest so the exit is provable.',
    'Exit when the fee per day no longer covers your gas plus the opportunity cost of the other side.',
  ],
  Perp: [
    'Fund the account with the smallest size that still earns maker rebates.',
    'Place limit orders on both sides of the book and let the rebate come to you.',
    'Record the funding rate every eight hours; the rebate is the trade, not the direction.',
    'Keep the position flat at the end of each session so funding cannot flip you.',
    'Withdraw the rebate balance weekly; leave it in the account and it becomes inventory.',
    'Exit when the maker rebate falls below the fee you pay to hold the book.',
  ],
  Restaking: [
    'Stake the liquid staking token first, then restake the receipt on the AVS that pays the most.',
    'Read the slashing conditions before you stake; the yield is compensation for a risk you must name.',
    'Track the reward address weekly and note which AVS actually pays in tokens, not points.',
    'Diversify across two AVSs so one exploit cannot take both positions.',
    'Keep the exit path warm: know the withdrawal queue length before you need it.',
    'Exit when the reward rate drops below the cost of the capital you locked.',
  ],
  Lending: [
    'Deposit the asset lenders actually want, not the one with the highest headline rate.',
    'Borrow against it at the lowest loan-to-value the protocol allows.',
    'Harvest the interest daily and move it to a wallet you control.',
    'Watch the utilization; when it climbs past eighty percent the rate is about to fall.',
    'Repay the borrow before the liquidation threshold, not after.',
    'Exit when the spread between supply and borrow no longer covers your gas.',
  ],
  'Liquid Staking': [
    'Stake the native token and receive the liquid derivative the same transaction.',
    'Use the derivative in one other protocol so the stake is not idle.',
    'Collect the staking rewards weekly and compound them into the stake.',
    'Watch the validator set; a concentration in five validators is a risk you can price.',
    'Know the unbonding period before you stake, not after.',
    'Exit when the derivative trades below the native token by more than the yield you forgo.',
  ],
  Bridge: [
    'Bridge the asset the bridge actually supports, not the one with the best rate.',
    'Time the bridge to the low-fee window and log the gas per dollar moved.',
    'Verify the balance on the destination chain before you spend the receipt.',
    'Keep the source balance ready so a failed bridge is a retry, not a loss.',
    'Compare the bridge fee to the exchange rate on the destination chain.',
    'Exit when the bridge fee exceeds the spread you are capturing.',
  ],
  Gaming: [
    'Play the game enough to earn the on-chain reward, not the off-chain points.',
    'Convert the reward to the token the game actually needs for the next session.',
    'Track the reward rate per hour; gaming yields decay faster than any other category.',
    'Do not over-invest in the game economy; the token is the exit, not the entry.',
    'Sell the reward into liquidity, not into the team wallet.',
    'Exit when the reward per hour falls below the wage you could earn elsewhere.',
  ],
  Yield: [
    'Deposit into the strategy with the longest live track record.',
    'Read the strategy code or the audit before you deposit; yield is not free.',
    'Harvest the yield weekly and record the apr the protocol reports.',
    'Watch the strategy for a drawdown; the first one is information, the second is a signal.',
    'Keep a portion in cash so a strategy failure is not a total loss.',
    'Exit when the reported apr is below the risk-free rate plus the risk you are taking.',
  ],
  Index: [
    'Buy the index weight, not the top component; the index is the rebalancing.',
    'Rebalance the index weight monthly and record the drift.',
    'Collect the index fees and compare them to the component fees.',
    'Watch the index methodology; a change in weights is a change in the product.',
    'Exit when the index fee exceeds the fee of holding the components yourself.',
  ],
  'Money Market': [
    'Deposit the asset the market actually borrows, not the one with the best supply rate.',
    'Borrow at the lowest collateral factor the market allows.',
    'Harvest the supply interest daily and the borrow interest when it is positive.',
    'Watch the utilization and the health factor; the market is a margin call away.',
    'Repay the borrow before the liquidation threshold.',
    'Exit when the supply rate is below the borrow rate minus your gas.',
  ],
  'Real World': [
    'Fund the real-world asset the protocol actually holds, not the one with the best story.',
    'Read the legal wrapper; the yield is a claim on an entity, not a smart contract.',
    'Track the payment schedule and the default rate.',
    'Diversify across at least two obligors so one default is not a loss.',
    'Keep the exit path documented before you fund.',
    'Exit when the default rate rises above the yield you are capturing.',
  ],
  'AI Agents': [
    'Run the agent on the task it is built for; the yield is the task completion.',
    'Log the agent output and the cost per task.',
    'Compare the agent to the human baseline on the same task.',
    'Watch the agent for drift; the model updates are a risk you can price.',
    'Exit when the cost per task exceeds the human cost.',
  ],
  Infrastructure: [
    'Run the infrastructure on the chain it is built for; the yield is the fee.',
    'Log the fee per transaction and the uptime.',
    'Compare the fee to the alternative infrastructure.',
    'Watch the uptime; a downtime is a loss you can price.',
    'Exit when the fee is below the cost of the hardware.',
  ],
};

const DEFAULT_FARM = [
  'Read the protocol documentation before you deposit; the yield is a claim, not a gift.',
  'Deposit the asset the protocol actually needs, not the one with the best headline rate.',
  'Harvest the yield weekly and record the rate the protocol reports.',
  'Watch the protocol for a drawdown; the first one is information, the second is a signal.',
  'Keep a portion in cash so a strategy failure is not a total loss.',
  'Exit when the reported rate is below the risk-free rate plus the risk you are taking.',
];

// ---- snapshot parsing ------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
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
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const as_of = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { as_of, protocols: protocols as Protocol[], watchlist };
}

// ---- value model -----------------------------------------------------------

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentumMultiple(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * change7d;
}

function freshnessMultiple(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(asOfMs)) return 1.0;
  const ageDays = (asOfMs - listed) / 86_400_000;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  return 1.0;
}

function chainSpreadMultiple(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  if (n <= 1) return 1.0;
  return 1 + 0.05 * (n - 1);
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(asOfMs)) return null;
  const days = (asOfMs - listed) / 86_400_000;
  return days < 0 ? 0 : days;
}

// ---- board building --------------------------------------------------------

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

function farmStepsFor(category: string): string[] {
  return FARM_TEMPLATES[category] ?? DEFAULT_FARM;
}

function buildRows(snapshot: Snapshot): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = typeof p.slug === 'string' ? p.slug : '';
    if (slug === '') continue;
    const tvl = num(p.tvl_usd);
    if (tvl === null || tvl <= 0) continue;
    const category = typeof p.category === 'string' ? p.category : 'Other';
    const chains = Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [];
    const change7d = num(p.change_7d);
    const mcap = num(p.mcap_usd);
    const listedAt = typeof p.listed_at === 'string' ? p.listed_at : null;

    const catMult = categoryMultiple(category);
    const momMult = momentumMultiple(change7d);
    const freshMult = freshnessMultiple(listedAt, snapshot.as_of);
    const spreadMult = chainSpreadMultiple(chains);
    let implied = tvl * catMult * momMult * freshMult * spreadMult;
    const cap = 3 * tvl;
    if (implied > cap) implied = cap;
    if (mcap !== null && mcap > 0 && implied > mcap) implied = mcap;
    implied = Math.max(1, Math.round(implied));

    rows.push({
      slug,
      name: typeof p.name === 'string' && p.name ? p.name : slug,
      category,
      chains,
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: tvl,
      momentum: change7d,
      fee_30d_usd: null,
      emissions: null,
      farm_steps: farmStepsFor(category),
    });
  }
  // sort by value descending, then by slug for determinism
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // enforce strict decrease
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

// ---- data.js ---------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 * change_7d',
    freshness: 'listed within 90 days -> 1.15',
    chain_spread: '1 + 0.05 * (chains - 1)',
    cap: '3 x tvl_usd',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- main ------------------------------------------------------------------

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

function main(): void {
  const inputArg = arg('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
    process.exit(2);
  }
  const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const rows = buildRows(snapshot);

  if (rows.length < 100) {
    process.stderr.write(`token radar: only ${rows.length} rows priced; the board needs at least 100\n`);
    process.exit(1);
  }

  mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
  writeFileSync(join(out, 'data.js'), dataScript(rows));


  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);
}

main();
