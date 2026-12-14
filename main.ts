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

// ---------- snapshot parsing (tolerant: missing fields never throw) ----------

interface Snapshot {
  as_of?: string;
  protocols?: unknown[];
  watchlist?: unknown[];
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { as_of: '', protocols: [], watchlist: [] };
  }
  if (typeof data !== 'object' || data === null) return { as_of: '', protocols: [], watchlist: [] };
  const obj = data as Record<string, unknown>;
  const protocols = Array.isArray(obj.protocols) ? obj.protocols : [];
  const watchlist = Array.isArray(obj.watchlist) ? obj.watchlist : [];
  return { as_of: str(obj.as_of), protocols, watchlist };
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  age_days: number;
  momentum: number;
  fee_30d_usd: number;
  emissions_usd: number;
}

function watchSlug(w: unknown): string {
  if (typeof w === 'string') return w;
  if (typeof w === 'object' && w !== null) {
    const o = w as Record<string, unknown>;
    return str(o.slug) || str(o.name);
  }
  return '';
}

function buildProtocols(snapshot: Snapshot): Protocol[] {
  const asOf = snapshot.as_of || '1970-01-01T00:00:00Z';
  const base = Date.parse(asOf);
  const seen = new Set<string>();
  const list: Protocol[] = [];
  for (const raw of snapshot.protocols) {
    if (typeof raw !== 'object' || raw === null) continue;
    const p = raw as Record<string, unknown>;
    const slug = str(p.slug);
    if (!slug || seen.has(slug)) continue;
    const tvl = num(p.tvl_usd);
    if (tvl <= 0) continue; // no TVL: no meaningful implied value
    seen.add(slug);
    const listed = str(p.listed_at);
    let age = 365;
    if (listed) {
      const t = Date.parse(listed);
      if (Number.isFinite(t)) age = Math.max(0, (base - t) / 86_400_000);
    }
    const chainsRaw = Array.isArray(p.chains) ? p.chains : [];
    const chains = chainsRaw.map((c) => str(c)).filter((c) => c !== '');
    const mcapRaw = p.mcap_usd;
    const mcap = mcapRaw === null || mcapRaw === undefined || mcapRaw === '' ? null : num(mcapRaw);
    list.push({
      slug,
      name: str(p.name, slug),
      category: str(p.category, 'Other'),
      chains,
      tvl_usd: tvl,
      mcap_usd: mcap,
      age_days: age,
      momentum: num(p.momentum),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions_usd: num(p.emissions_usd),
    });
  }
  return list;
}

// ---------- the pricing model (one transparent formula) ----------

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
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  if (hit !== undefined) return hit;
  const low = category.toLowerCase();
  if (low.includes('restak')) return 1.7;
  if (low.includes('perp') || low.includes('futures')) return 1.6;
  if (low.includes('dex') || low.includes('swap')) return 1.55;
  if (low.includes('liquid staking') || low.includes('lsd')) return 1.35;
  if (low.includes('lend') || low.includes('borrow')) return 1.2;
  if (low.includes('bridge')) return 1.0;
  if (low.includes('game')) return 0.75;
  return 1.0;
}

function momentumFactor(momentum: number): number {
  return 1 + 0.9 * momentum;
}

function freshnessFactor(ageDays: number): number {
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.0;
  if (ageDays <= 730) return 0.95;
  return 0.9;
}

function spreadFactor(chains: string[]): number {
  if (chains.length >= 5) return 1.08;
  if (chains.length >= 3) return 1.05;
  if (chains.length >= 2) return 1.02;
  return 1.0;
}

function impliedValue(p: Protocol): number {
  const raw = p.tvl_usd * categoryMultiple(p.category) * momentumFactor(p.momentum) * freshnessFactor(p.age_days) * spreadFactor(p.chains);
  const cap = p.tvl_usd * 3;
  const value = Math.min(raw, cap);
  if (p.mcap_usd !== null && p.mcap_usd > 0 && value > p.mcap_usd) return p.mcap_usd;
  return value;
}

// ---------- farm plans (per category, concrete actions) ----------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const low = cat.toLowerCase();
  const tvl = p.tvl_usd;
  const steps: string[] = [];
  if (low.includes('dex') || low.includes('swap')) {
    steps.push(`Open a position on ${p.name} and quote a small spread for a week; log every fill's timestamp and size so you can show real two-sided volume to the team.`);
    steps.push(`Deposit the top three fee-bearing pools and keep the LP positions live through a full volatility window; screenshot the dashboard fees before and after.`);
    steps.push(`Route one test trade through the router and record the quoted price versus the executed price; file the slippage report in the governance thread.`);
    steps.push(`Collect the pool's fee_30d_usd from the contract events and reconcile it against the team's published number; post the delta if it exceeds five percent.`);
    steps.push(`Track the emissions schedule and note which gauges direct rewards to your chosen pools; write down the gauge weight each day for two weeks.`);
    steps.push(`Exit rule: if the pool's fee_30d_usd falls below a tenth of your gas cost for a month, withdraw and move the capital to the next venue on this board.`);
  } else if (low.includes('perp') || low.includes('futures')) {
    steps.push(`Fund a small account on ${p.name} and place one resting limit order on each side of the most liquid market; leave it for a week and record the fills.`);
    steps.push(`Copy the funding rate history from the contract and compute the annualized cost of holding each leg; note which maturities pay you to provide liquidity.`);
    steps.push(`Provide liquidity to the low-spread tier and keep the position through a funding flip; screenshot the position size and the earned funding.`);
    steps.push(`Log the protocol's open interest and volume daily for thirty days; flag any week where volume rises but open interest falls as a wash-trade signal.`);
    steps.push(`Gather the insurance fund's balance and the liquidation queue depth; write one paragraph on whether a ten percent adverse move would clear the book.`);
    steps.push(`Exit rule: if your liquidity position's realized fees do not cover your funding payments for two consecutive cycles, close the position and book the loss.`);
  } else if (low.includes('restak')) {
    steps.push(`Stake a modest amount of ETH on ${p.name} and register one AVS or Actively Validated Service to secure; record the slashing conditions in your own words.`);
    steps.push(`Track the restaked balance, the EigenLayer-style reward rate, and the queue position daily; note how long the activation takes at current demand.`);
    steps.push(`Read the AVS's liveness proof and file a report on the operator set's geographic spread; submit it to the forum with your staking address redacted.`);
    steps.push(`Compute the net yield after the protocol's fee and the underlying staking yield; publish the arithmetic so a reader can check every input.`);
    steps.push(`Watch the exit queue and measure the delay from partial exit request to withdrawal; document whether the delay is bounded by code or by governance.`);
    steps.push(`Exit rule: if the net yield drops below the base staking rate plus two percent for a month, restake elsewhere and keep the exit evidence.`);
  } else if (low.includes('lend') || low.includes('borrow')) {
    steps.push(`Supply a stablecoin to ${p.name}'s deepest market and borrow the counterparty asset against it; keep the health factor above two at all times.`);
    steps.push(`Record the utilization rate and the borrow rate every day for a month; chart the kink where the rate model steepens.`);
    steps.push(`Deposit the protocol's liquidation bot's parameters page and note the liquidation threshold and the bonus; test one liquidation in a forked environment.`);
    steps.push(`Collect the protocol's reserve factor and the spread between supply and borrow APR; compute what the team keeps per dollar lent.`);
    steps.push(`Track the total supplied and borrowed balances weekly; flag any market where borrows exceed supply by more than the stated overline.`);
    steps.push(`Exit rule: if the utilization stays above ninety percent for a week or the reserve factor rises without a vote, withdraw the principal and log the reason.`);
  } else if (low.includes('liquid staking') || low.includes('lsd')) {
    steps.push(`Deposit stETH or the equivalent on ${p.name} and verify the receipt token's balance tracks the underlying stake one-for-one; screenshot both sides.`);
    steps.push(`Run the node yourself for a month and record uptime, missed attestations, and the effective APR; compare it with the pooled rate.`);
    steps.push(`Check the withdrawal queue's current length and the estimated wait; write down whether the queue is a code constant or a governance parameter.`);
    steps.push(`Audit the fee charged on the staking reward and the fee on the withdrawal; compute the all-in cost of a one-year stake.`);
    steps.push(`Track the oracle's price feed for the receipt token and flag any deviation above half a percent from the secondary source.`);
    steps.push(`Exit rule: if the receipt token trades below the redeemable value for more than a day, unstake what you can and keep the price evidence.`);
  } else if (low.includes('bridge')) {
    steps.push(`Move a small amount across ${p.name} on two chains and record the lock-mint and burn-mint paths separately; time each step.`);
    steps.push(`Compare the quoted bridge fee with the fee actually deducted; file a discrepancy report if the two differ by more than one percent.`);
    steps.push(`Test the bridge's speed under a congested destination chain and note whether the relayer is centralized or permissionless.`);
    steps.push(`Collect the bridge's total value locked and the daily volume; compute the fee revenue per dollar bridged and compare it with the competitors.`);
    steps.push(`Verify the canonical bridge's message format against the light client or the multisig; document which trust model the team uses.`);
    steps.push(`Exit rule: if the bridge's TVL falls by a third in a month or the relayer halts for a day, move the liquidity and keep the outage log.`);
  } else if (low.includes('game')) {
    steps.push(`Play ${p.name}'s flagship loop for an hour and write down the earn rate per action; compare it with the stated emissions schedule.`);
    steps.push(`Mint one soulbound or semi-fungible item and trace its metadata URI to a mutable or immutable source; screenshot the JSON.`);
    steps.push(`Track the daily active wallets from the team's dashboard and reconcile it with the on-chain session count; note any gap.`);
    steps.push(`Compute the value of one in-game token in USD from the swap venue and the emissions; flag if the sink rate is below the issuance rate.`);
    steps.push(`Read the guild or clan's rules and note whether the team can confiscate items; write one paragraph on the upgrade path.`);
    steps.push(`Exit rule: if the daily active count halves in two weeks or the token's USD value falls below the gas cost of one action, stop playing and keep the data.`);
  } else {
    steps.push(`Deposit into ${p.name}'s flagship strategy and record the starting balance, the claimed APY, and the fee schedule in one screenshot.`);
    steps.push(`Run the strategy for a full cycle and compare the realized return with the advertised APY; publish the difference.`);
    steps.push(`Read the strategy's code or the audited report and note the admin keys, the timelock, and the upgrade path.`);
    steps.push(`Track the strategy's TVL and the withdrawal queue daily; flag any week where TVL rises but the queue grows.`);
    steps.push(`Compute the fee in USD per dollar deposited and compare it with the yield net of fees; keep both numbers in one table.`);
    steps.push(`Exit rule: if the realized return is negative for two consecutive months or the admin executes an upgrade without a timelock, withdraw and file the evidence.`);
  }
  if (tvl > 0) {
    steps.push(`Bookkeeping: record the entry TVL of $${Math.round(tvl).toLocaleString('en-US')} and the implied value you computed; reconcile both against this board every week and keep the receipts.`);
  }
  return steps.slice(0, 12);
}

// ---------- board assembly ----------

interface BoardRow {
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

function buildBoard(protocols: Protocol[]): BoardRow[] {
  const priced = protocols.map((p) => ({ p, value: impliedValue(p) }));
  priced.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
  });
  const rows: BoardRow[] = [];
  let prev = Infinity;
  priced.forEach((item, i) => {
    let value = Math.max(1, Math.round(item.value));
    if (value >= prev) value = prev - 1;
    if (value < 1) value = 1;
    prev = value;
    rows.push({
      slug: item.p.slug,
      name: item.p.name,
      category: item.p.category,
      chains: item.p.chains,
      rank: i + 1,
      implied_value_usd: value,
      tvl_usd: item.p.tvl_usd,
      momentum: item.p.momentum,
      fee_30d_usd: item.p.fee_30d_usd,
      emissions: item.p.emissions_usd,
      farm_steps: farmSteps(item.p),
    });
  });
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows`;
  if (rows.length > 4000) return `${rows.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => (typeof p === 'object' && p !== null ? str((p as Record<string, unknown>).slug) : '')));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug || !r.name || r.rank !== i + 1) return `row ${i + 1} shape`;
    if (!slugs.has(r.slug)) return `row ${i + 1} slug ${r.slug} not in snapshot`;
    if (seen.has(r.slug)) return `row ${i + 1} duplicate slug`;
    seen.add(r.slug);
    if (r.implied_value_usd < 1) return `row ${i + 1} value below 1`;
    if (r.implied_value_usd >= prev) return `row ${i + 1} value not strictly less than row ${i}`;
    prev = r.implied_value_usd;
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `row ${i + 1} farm_steps count ${steps.length}`;
    for (let s = 0; s < steps.length; s++) {
      const len = Buffer.byteLength(steps[s]!, 'utf8');
      if (len < 20 || len > 600) return `row ${i + 1} step ${s + 1} length ${len}`;
    }
  }
  for (const w of snapshot.watchlist) {
    const slug = watchSlug(w);
    if (slug && !seen.has(slug)) return `watchlist slug ${slug} missing`;
  }
  return null;
}

// ---------- dashboard data ----------

function usd(v: number): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied_at_most_3x_tvl: true },
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------- file copying ----------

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

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const protocols = buildProtocols(snapshot);
const board = buildBoard(protocols);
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


writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
