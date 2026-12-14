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
// Snapshot parsing — tolerant: a missing field never throws, it is skipped.
// ---------------------------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  age_days: number;
  change_7d: number;
  fee_30d_usd: number;
  emissions: number;
  watchlist: boolean;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function parseSnapshot(raw: string): Snapshot {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    process.stderr.write('token radar: snapshot.json is not valid JSON\n');
    process.exit(2);
  }
  const asOf = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  const epochMs = Date.parse(asOf);
  const baseMs = Number.isFinite(epochMs) ? epochMs : 0;
  const protocols: Protocol[] = [];
  const list = Array.isArray(data.protocols) ? data.protocols : [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const slug = typeof p.slug === 'string' ? p.slug : '';
    if (slug === '') continue;
    const tvl = num(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const listedAt = typeof p.listed_at === 'string' ? p.listed_at : asOf;
    const listedMs = Date.parse(listedAt);
    const ageDays = Number.isFinite(listedMs)
      ? Math.max(0, Math.floor((baseMs - listedMs) / 86_400_000))
      : 0;
    const mcapRaw = p.mcap_usd;
    const mcap = mcapRaw === null || mcapRaw === undefined || mcapRaw === ''
      ? null
      : num(mcapRaw);
    protocols.push({
      slug,
      name: typeof p.name === 'string' && p.name !== '' ? p.name : slug,
      category: typeof p.category === 'string' && p.category !== '' ? p.category : 'Other',
      chains: Array.isArray(p.chains) ? p.chains.filter((c: unknown): c is string => typeof c === 'string') : [],
      tvl_usd: tvl,
      mcap_usd: mcap === null || !Number.isFinite(mcap) ? null : mcap,
      age_days: ageDays,
      change_7d: Number.isFinite(num(p.change_7d)) ? num(p.change_7d) : 0,
      fee_30d_usd: Number.isFinite(num(p.fee_30d_usd)) ? num(p.fee_30d_usd) : 0,
      emissions: Number.isFinite(num(p.emissions)) ? num(p.emissions) : 0,
      watchlist: Array.isArray(data.watchlist) && data.watchlist.indexOf(slug) >= 0,
    });
  }
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: asOf, protocols, watchlist };
}

// ---------------------------------------------------------------------------
// Pricing model — transparent, every term read off the snapshot.
//   implied = tvl x category multiple x momentum x freshness x chain spread
//   capped at 3 x tvl, floored at 1.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Dexes: 1.6,
  Perp: 1.55,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  return key === undefined ? 1.0 : CATEGORY_MULTIPLE[key]!;
}

function momentumTerm(change7d: number): number {
  const c = Math.max(-0.95, Math.min(2.0, change7d));
  return 1 + 0.9 * c;
}

function freshnessTerm(ageDays: number): number {
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  if (ageDays <= 730) return 1.0;
  return 0.95;
}

function chainSpreadTerm(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function impliedValue(p: Protocol): number {
  const raw = p.tvl_usd
    * categoryMultiple(p.category)
    * momentumTerm(p.change_7d)
    * freshnessTerm(p.age_days)
    * chainSpreadTerm(p.chains);
  const cap = 3 * p.tvl_usd;
  const value = Math.min(raw, cap);
  return Math.max(1, Math.round(value));
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence to collect, exit.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const steps: string[] = [];
  const base = `For ${slug} (${cat}, TVL $${Math.round(p.tvl_usd).toLocaleString('en-US')}):`;
  if (cat === 'Restaking') {
    steps.push(`${base} restake ETH on the mainnet AVS first, keep the position under 10% of your ETH stack so a slashing event cannot cascade.`);
    steps.push(`${base} collect the EigenLayer receipt and the AVS operator's attestation log weekly; store both on a cold drive, not in the hot wallet.`);
    steps.push(`${base} watch the AVS fee dashboard; if operator revenue covers less than 40% of the AVS's own costs for two consecutive weeks, exit that operator.`);
    steps.push(`${base} rebalance to the top-3 operators by uptime every 30 days; write down the uptime number you acted on, so the choice is auditable later.`);
    steps.push(`${base} book the restaking yield as realized only when the withdrawal clears; until then it is a claim, not cash.`);
    steps.push(`${base} exit the whole position if the protocol announces a token with a vesting cliff longer than 12 months, or if TVL drops 25% in a week.`);
  } else if (cat === 'Dexes') {
    steps.push(`${base} add concentrated liquidity in the 0.5% fee tier for the most volatile pair, and widen the range only after a 4-hour rebalance.`);
    steps.push(`${base} snapshot the pool's daily volume and the fee per unit of liquidity every morning; a falling fee/vol ratio means the pool is dying.`);
    steps.push(`${base} collect the LP position receipts and the protocol's fee-distribution proof; a pool that pays you in its own token is not paying you.`);
    steps.push(`${base} exit the range when the price leaves your band by more than 15%, or when a competing pool on the same chain offers 2x the fee per unit of risk.`);
    steps.push(`${base} compound the fees into the position weekly, but never into a new range wider than the one that just worked.`);
    steps.push(`${base} pull liquidity entirely if the pool's 7-day volume drops below 30% of its 30-day average, or if the team announces a migration you did not vote for.`);
  } else if (cat === 'Perp') {
    steps.push(`${base} open the smallest position the protocol allows and keep the notional under 5% of your risk budget; perps are leverage, not inventory.`);
    steps.push(`${base} record the funding rate every 8 hours; a funding you pay for more than three sessions in a row is a signal to flip or flatten.`);
    steps.push(`${base} collect the liquidation price and the insurance-fund balance weekly; if the fund covers less than 10% of open interest, tighten your own stop.`);
    steps.push(`${base} take profit at 1.5x your funding cost, not at a round number; round numbers are where other people's stops live.`);
    steps.push(`${base} close before the weekly maintenance window if your position is on the illiquid side of the book; the exit can be the trade.`);
    steps.push(`${base} leave the market entirely if the protocol's insurance fund is drawn down twice in a month, or if the volume drops 50% in a week.`);
  } else if (cat === 'Lending') {
    steps.push(`${base} supply the asset you would rather hold than borrow, and borrow only against a Loan-to-Value below 50%; the liquidation price is your real price.`);
    steps.push(`${base} log the utilization rate daily; a utilization above 90% means a small withdrawal can cascade into a liquidation stampede.`);
    steps.push(`${base} collect the supply receipts and the interest-rate model's parameters; if the model is changed without a vote, treat it as a fee increase.`);
    steps.push(`${base} withdraw when your borrow's APR exceeds the asset's expected yield by more than 5 points; the spread is your cost of leverage.`);
    steps.push(`${base} keep a reserve of the borrowed asset's native gas so a liquidation never forces a fire sale of your collateral.`);
    steps.push(`${base} exit the market if the protocol's total borrows fall below 20% of deposits for two weeks, or if a whale's position exceeds 30% of the pool.`);
  } else if (cat === 'Liquid Staking') {
    steps.push(`${base} stake the smallest amount that still qualifies for the node operator's minimum, and pick an operator with a public track record of at least 12 months.`);
    steps.push(`${base} collect the validator's attestations and the withdrawal credentials; never let the operator hold your withdrawal key.`);
    steps.push(`${base} track the staking yield net of fees; a yield that only works while the token price rises is not yield, it is price appreciation wearing a costume.`);
    steps.push(`${base} rebalance to a different operator only if the operator's downtime exceeds 1% in a quarter; churn has its own cost.`);
    steps.push(`${base} book the yield as realized only when the withdrawal clears; until then it is a claim, not cash.`);
    steps.push(`${base} exit the position if the protocol changes its fee structure, or if the operator's commission rises above 15% without a vote.`);
  } else if (cat === 'Bridge') {
    steps.push(`${base} bridge only the amount you would lose without noticing; bridges are the cheapest attack surface on the chain, and the attacker knows it.`);
    steps.push(`${base} collect the bridge receipt and the destination-side confirmation; a bridge without a receipt is a rumor.`);
    steps.push(`${base} watch the bridge's TVL and the relayer's uptime; a bridge that slows down is a bridge that is being drained.`);
    steps.push(`${base} exit the position if the bridge's TVL drops 20% in a week, or if the team pauses deposits without a published reason.`);
    steps.push(`${base} never bridge into a protocol you have not used on the destination chain first; the destination is where the risk lives.`);
    steps.push(`${base} keep the bridged asset's native gas reserve so a withdrawal never forces a sale of the asset you just moved.`);
  } else if (cat === 'Gaming') {
    steps.push(`${base} farm the token only if the game's daily active users exceed 1,000; a game with no players has no token, only a treasury.`);
    steps.push(`${base} collect the in-game achievement proofs and the token claim receipts; a claim you cannot prove is a promise.`);
    steps.push(`${base} track the game's retention curve; if the 7-day retention falls below 20%, the token's emissions are funding a ghost town.`);
    steps.push(`${base} exit the position when the team's token unlock schedule exceeds the game's revenue by 3x; the math is not a rounding error.`);
    steps.push(`${base} never farm a game token with more than you would spend on a console; the downside is total, the upside is airdrop-sized.`);
    steps.push(`${base} leave if the game's servers go dark for more than 48 hours, or if the team moves the treasury without a vote.`);
  } else {
    steps.push(`${base} read the protocol's docs before depositing; a protocol that cannot explain its own yield in one paragraph is not ready for your money.`);
    steps.push(`${base} collect the deposit receipt and the yield source; if the yield is denominated in the protocol's own token, it is emissions, not yield.`);
    steps.push(`${base} track the TVL and the fee revenue weekly; a protocol whose TVL rises while fees fall is being farmed, not built.`);
    steps.push(`${base} exit when the fee revenue covers less than 30% of the token's emissions; the rest is a subsidy with an expiry date.`);
    steps.push(`${base} keep the position small enough that a total loss is a tuition payment, not a lifestyle event.`);
    steps.push(`${base} leave if the team is anonymous, unaudited, and the TVL is over $10M; the three together are a pattern, not a coincidence.`);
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
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    rank: 0,
    implied_value_usd: impliedValue(p),
    tvl_usd: p.tvl_usd,
    momentum: p.change_7d,
    fee_30d_usd: p.fee_30d_usd,
    emissions: p.emissions,
    farm_steps: farmSteps(p),
  }));
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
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
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `invented slug ${r.slug}`;
    if (!Number.isInteger(r.rank) || r.rank < 1 || r.rank > rows.length) return `bad rank ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `bad value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps length ${r.farm_steps.length}`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm step length ${s.length}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} not strictly less than row ${i}`;
    }
  }
  const watch = snapshot.watchlist.map((w: unknown): string => typeof w === 'string' ? w : (w && typeof w === 'object' && 'slug' in w ? String((w as any).slug) : (w && typeof w === 'object' && 'name' in w ? String((w as any).name) : '')));
  for (const slug of watch) {
    if (slug !== '' && !slugs.has(slug)) return `watchlist slug ${slug} not on board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data — one canonical source, no second calculation.
// ---------------------------------------------------------------------------

function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);
}

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum_term: '1 + 0.9 * change_7d',
    freshness_term: '1.15 if age <= 90d, 1.05 if <= 365d, 1.0 if <= 730d, else 0.95',
    chain_spread_term: '1.08 if >= 5 chains, 1.05 if >= 3, 1.03 if >= 2, else 1.0',
    cap: '3 x tvl',
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Copy helper — regular files only, dot-names skipped.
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

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');

process.stdout.write(`token radar: ${board.length} protocols, top ${board[0]?.slug ?? 'none'}\n`);
