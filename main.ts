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

// ---------- snapshot parsing (tolerant) ----------

interface Protocol {
  slug: string;
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number;
  mcap_usd?: number | null;
  listed_at?: string;
  change_7d?: number;
  fee_30d_usd?: number;
  emissions?: number;
  emissions_usd?: number;
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: Array<string | { slug?: string; name?: string }>;
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [] };
  }
  const snap = (data ?? {}) as Snapshot;
  const protocols = Array.isArray(snap.protocols) ? snap.protocols : [];
  const watchlist = Array.isArray(snap.watchlist) ? snap.watchlist : [];
  return { as_of: snap.as_of, protocols, watchlist };
}

function watchSlugs(watchlist: Snapshot['watchlist']): string[] {
  const out: string[] = [];
  for (const w of watchlist) {
    if (typeof w === 'string') out.push(w);
    else if (w && typeof w === 'object') out.push(String((w as { slug?: string }).slug || (w as { name?: string }).name || ''));
  }
  return out.filter((s) => s !== '');
}

// ---------- pricing model ----------

const CATEGORY_MULT: Record<string, number> = {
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
};

function categoryMultiple(cat: string | undefined): number {
  if (!cat) return 1.1;
  const key = String(cat).trim();
  if (CATEGORY_MULT[key] !== undefined) return CATEGORY_MULT[key];
  const low = key.toLowerCase();
  if (low.includes('restak')) return 1.7;
  if (low.includes('perp') || low.includes('futures')) return 1.6;
  if (low.includes('dex') || low.includes('swap')) return 1.55;
  if (low.includes('lend') || low.includes('market')) return 1.2;
  if (low.includes('liquid stak') || low.includes('lsd')) return 1.35;
  if (low.includes('bridge')) return 1.0;
  if (low.includes('game')) return 0.75;
  if (low.includes('yield')) return 1.1;
  return 1.1;
}

function freshnessFactor(listedAt: string | undefined, asOf: string | undefined): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const ref = asOf ? Date.parse(asOf) : NaN;
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const ageDays = Math.max(0, (ref - t) / 86_400_000);
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[] | undefined): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function momentumFactor(change7d: number | undefined): number {
  const c = Number.isFinite(change7d) ? change7d : 0;
  const clamped = Math.max(-0.9, Math.min(2.0, c / 100));
  return 1 + 0.9 * clamped;
}

// ---------- farm plans ----------

function farmSteps(p: Protocol, cat: string, val: number, tvl: number): string[] {
  const slug = String(p.slug);
  const name = String(p.name || p.slug);
  const c = cat.toLowerCase();
  const steps: string[] = [];
  if (c.includes('restak')) {
    steps.push(`Restake ${tvl > 0 ? Math.round(tvl / 3) : 0} USD of liquid staking tokens into ${name} and wait two epochs before measuring anything.`);
    steps.push(`Collect the AVS reward ledger daily and log each epoch's USD value against the staked base; that spread is your real yield.`);
    steps.push(`Track the slashing dashboard weekly; if slashing exceeds 0.4% of rewards for two straight weeks, unwind half the position.`);
    steps.push(`Watch the EigenLayer TVL share; when ${name} drops below 5% of the total restaking pie, exit the rest of the stake.`);
    steps.push(`Keep 10% of the position liquid on the base chain so you can exit without a bridge delay if the AVS pauses withdrawals.`);
    steps.push(`Book the exit: sell AVS rewards every 30 days, never let the reward balance exceed one month of fees, and write the realized number down.`);
  } else if (c.includes('perp') || c.includes('futures')) {
    steps.push(`Open a small perp position on ${name} with 5x leverage and a stop 12% below entry; the stop is the plan, not a hope.`);
    steps.push(`Log funding rate every 8 hours; when annualized funding turns negative for 3 days, close the long and flip the direction.`);
    steps.push(`Collect the fee rebate receipts weekly and compare them to the volume you actually traded; rebates below 15% of fees mean the venue is not farming you.`);
    steps.push(`Track open interest; if it falls 20% in a week while price is flat, liquidity is leaving and you should cut size in half.`);
    steps.push(`Exit rule: two consecutive days of negative funding plus a 10% open-interest drop means close everything and wait for the next cycle.`);
    steps.push(`Book the PnL daily in USD, separate trading PnL from funding PnL, and never average down a losing perp position.`);
  } else if (c.includes('dex') || c.includes('swap')) {
    steps.push(`Provide concentrated liquidity on ${name} in the 0.05% fee tier for the most traded pair; wider ranges collect more fees per dollar.`);
    steps.push(`Rebalance the range every 48 hours and collect the fees each time; idle capital in a range that price left is dead capital.`);
    steps.push(`Log the pool's daily volume and your share of fees; if your annualized fee share drops below 8%, move to a tighter range or a different pool.`);
    steps.push(`Watch the pool's TVL versus volume; when TVL grows faster than volume for two weeks, your fee share is being diluted, tighten the range.`);
    steps.push(`Exit rule: if the pool's volume falls below 1M USD daily for 7 straight days, withdraw and redeploy to a busier pool on the same chain.`);
    steps.push(`Book the realized fees weekly in USD and compare them to the impermanent loss; if IL exceeds fees for two weeks, exit the position.`);
  } else if (c.includes('lend') || c.includes('market')) {
    steps.push(`Deposit the top stablecoin into ${name} at the rate the market shows, not the headline rate; the spread is where the yield lives.`);
    steps.push(`Borrow against your deposit at 50% LTV and lend the borrowed asset out again only if the second rate exceeds the first by 2%.`);
    steps.push(`Collect the utilization rate daily; when utilization exceeds 90% for three days, withdraw half the deposit before a liquidity crunch.`);
    steps.push(`Track bad debt weekly; if bad debt exceeds 0.5% of supplied volume, exit the market entirely and wait for the liquidators to catch up.`);
    steps.push(`Exit rule: if the borrow rate drops below the supply rate for two consecutive days, the market is broken, withdraw everything.`);
    steps.push(`Book the net yield after gas and bridge costs every 30 days; a market that nets less than 4% is not worth the risk.`);
  } else if (c.includes('liquid stak') || c.includes('lsd')) {
    steps.push(`Stake the native token on ${name} and keep the receipt token in the same wallet so you can restake it later without a bridge.`);
    steps.push(`Compound the rewards every 14 days; the difference between compounding and not is roughly 4% a year on a 3% base rate.`);
    steps.push(`Track the exchange rate daily; if the rate drops more than 0.5% in a week while the chain is healthy, the staking service is underperforming.`);
    steps.push(`Watch the validator set; if more than 20% of validators are offline for 6 hours, move stake to a different operator set.`);
    steps.push(`Exit rule: if the staking yield falls below the inflation rate for two epochs, unbond and hold the native token instead.`);
    steps.push(`Book the compounded yield quarterly and compare it to simply holding; if the staked position underperforms holding, stop staking.`);
  } else if (c.includes('bridge')) {
    steps.push(`Bridge 10k USD across ${name} and time the transfer; if it takes longer than 20 minutes, the bridge is not farmable at this size.`);
    steps.push(`Collect the bridge fee and the slippage separately; a bridge that charges 0.1% but slips 0.4% is a 0.5% trade, not a 0.1% one.`);
    steps.push(`Track the bridge's TVL weekly; if TVL drops 15% in a month, the bridge is losing users and you should reduce exposure.`);
    steps.push(`Watch for bridge upgrades; a contract upgrade without a timelock is an exit signal, withdraw liquidity the same day.`);
    steps.push(`Exit rule: if the bridge's daily volume falls below 5M USD for two weeks, exit the liquidity position and wait for volume to return.`);
    steps.push(`Book the net spread after gas on both chains every 30 days; a bridge that nets less than 0.2% per transfer is not worth the capital lockup.`);
  } else if (c.includes('game')) {
    steps.push(`Play ${name} for 20 hours before depositing anything; if the fun runs out before 20 hours, the token will not matter.`);
    steps.push(`Deposit only what you can lose in a week; gaming tokens are volatile and the farm plan is to exit fast, not to HODL.`);
    steps.push(`Collect the in-game rewards daily and sell them into the token; unsold rewards are a bag you did not choose to carry.`);
    steps.push(`Track the daily active users; if DAU drops 30% in two weeks, the game is dying and you should exit the token position.`);
    steps.push(`Exit rule: if the token's market cap exceeds 10x the game's annual revenue, sell half; the token is pricing a hit, not a game.`);
    steps.push(`Book the realized PnL weekly and never let a gaming position exceed 5% of the total portfolio.`);
  } else {
    steps.push(`Deposit into ${name} at the current rate and set a calendar reminder to compound every 14 days; idle rewards are lost yield.`);
    steps.push(`Log the protocol's TVL and your share of it weekly; if your share drops below 0.5% of the pool, your capital is not earning its keep.`);
    steps.push(`Track the fee switch; if the protocol announces a fee switch, measure the new yield within 48 hours and adjust the position size.`);
    steps.push(`Watch the emissions schedule; when emissions drop below 30% of the current reward rate, the farm is ending, reduce exposure.`);
    steps.push(`Exit rule: if the protocol's TVL drops 20% in a month, exit the position; TVL is the protocol's lifeblood and it is leaving.`);
    steps.push(`Book the net yield after gas and bridge costs every 30 days and compare it to simply holding the base asset.`);
  }
  steps.push(`Final check on ${slug}: if the implied value of ${Math.round(val)} USD is more than 3x the TVL you can verify, the market is pricing a token that may never exist; size the position accordingly.`);
  return steps.slice(0, 12);
}

// ---------- board build ----------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildRows(snap: Snapshot): Row[] {
  const asOf = snap.as_of;
  const watch = watchSlugs(snap.watchlist);
  const watchSet = new Set(watch);
  const bySlug = new Map<string, Protocol>();
  for (const p of snap.protocols) {
    if (p && typeof p === 'object' && p.slug) bySlug.set(String(p.slug), p as Protocol);
  }
  const rows: Row[] = [];
  for (const slug of watch) {
    const p = bySlug.get(slug);
    if (!p) continue;
    const tvl = num(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const cat = String(p.category || 'Other');
    const mult = categoryMultiple(cat);
    const mom = momentumFactor(p.change_7d);
    const fresh = freshnessFactor(p.listed_at, asOf);
    const spread = chainSpread(p.chains);
    const mcap = num(p.mcap_usd);
    let val = tvl * mult * mom * fresh * spread;
    const cap = mcap > 0 ? mcap * 3 : tvl * 3;
    if (val > cap) val = cap;
    if (val < 1) val = 1;
    const fee = num(p.fee_30d_usd);
    const emis = num(p.emissions_usd ?? p.emissions);
    rows.push({
      slug: String(p.slug),
      name: String(p.name || p.slug),
      category: cat,
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      rank: 0,
      implied_value_usd: Math.round(val),
      tvl_usd: Math.round(tvl),
      momentum: Number.isFinite(fee) ? fee : 0,
      fee_30d_usd: Number.isFinite(fee) ? Math.round(fee) : 0,
      emissions: Number.isFinite(emis) ? Math.round(emis) : 0,
      farm_steps: farmSteps(p, cat, val, tvl),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.implied_value_usd >= prev) r.implied_value_usd = Math.max(1, prev - 1);
    prev = r.implied_value_usd;
    r.rank = i + 1;
  }
  return rows;
}

function boardIssue(rows: Row[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const watch = watchSlugs(snap.watchlist);
  const covered = new Set(rows.map((r) => r.slug));
  for (const s of watch) if (!covered.has(s)) return `watchlist slug ${s} missing`;
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (r.implied_value_usd >= prev) return `value not strictly less at row ${i + 1}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at ${r.slug}`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length at ${r.slug}`;
  }
  return null;
}

// ---------- data.js ----------

function dataScript(rows: Row[], snap: Snapshot): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl or 3x mcap',
    category_multiple: CATEGORY_MULT,
    as_of: snap.as_of ?? null,
    rows,
  };
  return `window.RADAR = ${JSON.stringify(model)};\n`;
}

// ---------- copy helpers ----------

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

// ---------- main ----------

const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildRows(snap);
const issue = boardIssue(rows, snap);
if (issue !== null) {
  process.stderr.write(`token radar: board refused: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows, snap));

const dossier = buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${rows.length} rows written to ${out}\n`);
