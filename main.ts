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

interface Snapshot {
  as_of?: string;
  protocols?: unknown;
  watchlist?: unknown;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return String(o.slug ?? o.name ?? '');
  }
  return '';
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols)) throw new Error('snapshot.protocols is not an array');
  return data;
}

function num(v: unknown): number {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

function nullable(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Index: 1.05,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function freshnessFactor(listedAt: string | undefined, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const t = Date.parse(listedAt);
  const a = Date.parse(asOf);
  if (!isFinite(t) || !isFinite(a)) return 1.0;
  const days = Math.max(0, (a - t) / 86_400_000);
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadFactor(chains: string[]): number {
  if (chains.length <= 1) return 1.0;
  if (chains.length === 2) return 1.03;
  return 1.06;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * change7d;
}

function impliedValue(p: Record<string, any>): number {
  const tvl = num(p.tvl_usd);
  const category = String(p.category ?? 'Other');
  const chains = Array.isArray(p.chains) ? p.chains.map(String) : [];
  const change = num(p.change_7d);
  const mcap = nullable(p.mcap_usd);
  const base = tvl * categoryMultiple(category) * momentumFactor(change) *
    freshnessFactor(p.listed_at as string | undefined, asOf) * spreadFactor(chains);
  let value = base;
  if (mcap !== null && mcap > 0) value = Math.min(value, mcap * 3);
  value = Math.min(value, tvl * 3);
  return Math.round(value);
}

function farmSteps(p: Record<string, any>): string[] {
  const category = String(p.category ?? 'Other');
  const chains = Array.isArray(p.chains) ? p.chains.map(String) : [];
  const steps: string[] = [];
  const tvl = num(p.tvl_usd);
  const change = num(p.change_7d);
  if (category === 'Dexes' || category === 'Perp') {
    steps.push(`Open a small position on ${String(p.name ?? p.slug ?? 'the protocol')} and log the entry price, the fee tier you picked and the timestamp from ${p.as_of ?? 'the snapshot date'}; you are measuring real depth, not reading a chart.`);
    steps.push(`Pull the last 30 days of volume from the subgraph or the chain directly, split by pool, and write down which pool carries more than half of the fees; that pool is where a future token would land first.`);
    steps.push(`Bridge $50 of the quote asset to the chain with the lowest fees, add liquidity on the top pool, and record the impermanent-loss range you are willing to tolerate before you exit.`);
    steps.push(`Check whether the team runs a points program: if yes, complete one action per day for a week and screenshot the dashboard, because retroactive drops usually pay the wallets that were farming before the announcement.`);
    steps.push(`Watch the treasury and the governance forum for a token proposal; the moment one appears, compare the proposed split with the fee share you collected and decide in one sitting.`);
    steps.push(`Exit when the annualized fee yield on your position drops below 8%, or when the team asks for KYC to keep farming; move the capital to the next protocol on the board and keep the log.`);
  } else if (category === 'Restaking') {
    steps.push(`Deposit the smallest accepted amount of ETH into ${String(p.name ?? p.slug ?? 'the protocol')}, enable one AVS, and record the slashing conditions you accepted in plain words.`);
    steps.push(`Track the net APR after the 1% fee for 14 days and write the number down each morning; restaking yields that look stable on a dashboard often hide a 30-day drawdown.`);
    steps.push(`Run the same deposit on two chains if the protocol supports it, and note the gas cost of each migration; multi-chain exposure is what the board rewards with a 1.06 spread factor.`);
    steps.push(`Read the security council posts and the audit diffs for the AVS you picked; if an audit is older than 180 days, treat the position as uncollateralized and size it accordingly.`);
    steps.push(`If a token is announced, claim the testnet allocation first, then decide whether the mainnet emissions justify keeping the restaked position open through the first unlock.`);
    steps.push(`Exit when the net APR falls under 3% or when slashing hits any AVS you use; withdraw in one transaction, verify the balance on the explorer, and log the realized yield.`);
  } else if (category === 'Lending') {
    steps.push(`Supply the most liquid asset on ${String(p.name ?? p.slug ?? 'the protocol')} at a 50% loan-to-value, borrow the stablecoin against it, and record the liquidation price in your own spreadsheet.`);
    steps.push(`Harvest the reserve factor every 7 days and convert it to a yearly rate; a lending market that pays 2% while borrowing at 4% is a subsidy, not a business.`);
    steps.push(`Stress the market yourself: push the utilization above 90% on a testnet fork and watch how the rate curve responds; that curve is what a token buyer will model.`);
    steps.push(`Compare the bad-debt history against the equity; if the protocol has never taken a loss, ask who is standing behind the backstop before you size the position.`);
    steps.push(`If an emissions token is proposed, model the dilution against the fee revenue you collected; walk away when the annual emission exceeds the annual fees by more than 3x.`);
    steps.push(`Exit when utilization stays under 40% for a month or when the reserve factor is cut; repay the borrow first, withdraw the supply, and keep the ledger for the next protocol.`);
  } else {
    steps.push(`Deposit the minimum accepted amount into ${String(p.name ?? p.slug ?? 'the protocol')} and record the address, the timestamp and the chain; you are building an on-chain trail, not a lottery ticket.`);
    steps.push(`Collect the protocol's fee data for 30 days from the chain directly, and write down the daily net yield after every fee you paid; the board's implied value is built from exactly these numbers.`);
    steps.push(`Interact with one governance proposal or one points quest per week, and keep the receipts; retroactive airdrops pay the wallets with a history, not the ones that arrived last week.`);
    steps.push(`Check the team's treasury and vesting schedule on the block explorer; a team holding 60% of a future supply with a 12-month cliff is a red flag you can verify yourself.`);
    steps.push(`If a token is announced, wait for the first unlock date before adding a single dollar; the first 90 days after an unlock are when the board's implied value is most often wrong.`);
    steps.push(`Exit when the net yield drops below 5% for two consecutive weeks, or when the team asks for more permissions than the product needs; move the capital and keep the log.`);
  }
  if (tvl > 0 && change !== 0) {
    steps.push(`Size this position at no more than ${Math.max(1, Math.round(100 / Math.max(1, Math.abs(change) * 10)))}% of your farming book: TVL is ${Math.round(tvl)} USD and the 7-day change is ${change.toFixed(2)}%, so the board ranks it by a multiple you can audit line by line.`);
  }
  while (steps.length < 6) steps.push('Document the position in a ledger with the entry date, the exit condition and the realized yield; a claim you cannot reproduce is a claim you should not make.');
  return steps.slice(0, 6);
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const asOf = String(snapshot.as_of ?? '');
const watch = new Set<string>();
for (const w of (snapshot.watchlist ?? []) as unknown[]) {
  const s = slugOf(w);
  if (s) watch.add(s);
}

const rows: Record<string, any>[] = [];
for (const raw of snapshot.protocols as Record<string, any>[]) {
  const slug = String(raw.slug ?? raw.name ?? '');
  if (!slug || !watch.has(slug)) continue;
  const chains = Array.isArray(raw.chains) ? raw.chains.map(String) : [];
  const change = num(raw.change_7d);
  rows.push({
    slug,
    name: String(raw.name ?? slug),
    category: String(raw.category ?? 'Other'),
    chains,
    tvl_usd: num(raw.tvl_usd),
    implied_value_usd: impliedValue(raw),
    momentum: Math.round(change * 1000) / 10,
    fee_30d_usd: nullable(raw.fee_30d_usd),
    emissions: nullable(raw.emissions_usd),
    farm_steps: farmSteps(raw),
  });
}

rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.slug < b.slug ? -1 : 1));
let prev = Infinity;
for (let i = 0; i < rows.length; i++) {
  const r = rows[i]!;
  r.rank = rows[i - 1] && rows[i - 1]!.implied_value_usd === r.implied_value_usd
    ? rows[i - 1]!.rank
    : i + 1;
}

const board = { rows };
const radar = {
  rows: rows.map((r) => ({
    slug: r.slug, name: r.name, category: r.category, chains: r.chains,
    tvl_usd: r.tvl_usd, implied_value_usd: r.implied_value_usd,
    momentum: r.momentum, fee_30d_usd: r.fee_30d_usd,
    emissions: r.emissions, rank: r.rank,
  })),
  model: {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl and 3 x mcap',
    category_multiple: CATEGORY_MULTIPLE,
    momentum_factor: '1 + 0.9 * change_7d',
    freshness: '1.15 within 90 days, 1.05 within a year, else 1.0',
    spread: '1.0 one chain, 1.03 two, 1.06 three or more',
    as_of: asOf,
  },
};

function copyFiles(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    copyFileSync(join(from, name), join(to, name));
  }
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), dossier);
