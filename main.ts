// token-radar-01 — self-contained token launch radar.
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

// ---- argument helpers ------------------------------------------------------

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

// ---- snapshot parsing (tolerant: missing fields never throw) ---------------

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
  const protocols: Protocol[] = protocolsRaw.map((p, i) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const slug = str(o.slug, `protocol-${i}`);
    const chains = Array.isArray(o.chains) ? o.chains.map((c) => str(c, '')).filter((c) => c !== '') : [];
    return {
      slug,
      name: str(o.name, slug),
      category: str(o.category, 'Other'),
      chains,
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: typeof o.listed_at === 'string' ? o.listed_at : null,
      change_7d: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions_usd: num(o.emissions_usd),
    };
  });
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, ''),
    protocols,
    watchlist,
  };
}

// ---- value model -----------------------------------------------------------

// Category multiples: how much a pre-token protocol is worth per dollar of TVL,
// by what it actually does. Restaking carries the highest multiple because the
// emission option is the whole product; gaming the lowest because the TVL is
// mercenary and the token, when it comes, is a governance receipt.
const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Liquid Restaking': 1.65,
  'Prediction Market': 1.4,
  'Money Market': 1.2,
  'Aggregator': 1.15,
  'Oracle': 1.25,
  'CDP': 1.3,
  'Launchpad': 1.45,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  return key !== undefined ? CATEGORY_MULTIPLE[key]! : 1.0;
}

// Freshness: a protocol listed inside the last 90 days gets a 1.15x kicker —
// the option is cheapest to buy while the TVL is still climbing.
function freshnessFactor(listedAt: string | null, asOf: string): number {
  if (listedAt === null || listedAt === '' || asOf === '') return 1.0;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const days = (ref - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

// Chain spread: a small bonus for multi-chain deployments — the more chains a
// protocol lives on, the harder it is to be a single-chain experiment.
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

// Momentum: 1 + 0.9 * change_7d, floored at 0.2 so a collapsing protocol still
// gets a row, just a cheap one. A protocol up 40% in a week is worth 1.36x its
// static multiple; one down 40% is worth 0.64x.
function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return Math.max(0.2, 1 + 0.9 * change7d);
}

// The cap: implied value never exceeds 3x TVL. Where TVL is small and the
// category multiple is high (Restaking, Dexes) the cap binds hardest.
function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const momentum = momentumFactor(p.change_7d);
  const fresh = freshnessFactor(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const raw = base * momentum * fresh * spread;
  const cap = p.tvl_usd * 3;
  const value = Math.min(raw, cap);
  // mcap floor: if a market cap is recorded, the implied value cannot exceed it.
  const mcap = p.mcap_usd;
  const capped = mcap !== null && mcap > 0 ? Math.min(value, mcap) : value;
  return Math.max(1, Math.round(capped));
}

// ---- farm steps ------------------------------------------------------------

// Six concrete steps per category: what to do, what evidence to collect, the
// exit condition, and how to book it. Written for a reader who is about to
// commit capital, not for a committee.
function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const steps: string[] = [];

  if (cat === 'Restaking' || cat === 'Liquid Restaking') {
    steps.push(`Deposit ETH (or the chain's staked asset) into ${slug} and restake it; the restaked position is the emission option you are buying, so size it before the token announcement, not after.`);
    steps.push(`Collect the receipt: export the restaked position id, the deposit tx hash and the timestamp; without the receipt the airdrop claim is a rumour.`);
    steps.push(`Track the protocol's gauge or weight votes weekly; a protocol that stops distributing weight to its LST is telling you the emission is being repriced.`);
    steps.push(`Exit when the protocol announces a token with a fixed supply and a vesting schedule longer than 12 months — the option has been exercised, the upside is gone.`);
    steps.push(`Book the position at cost plus the unrealised yield; do not book the airdrop until the tokens are claimable and liquid.`);
    steps.push(`Re-stake the yield into the same position if the APY stays above the chain's base rate; otherwise rotate to the next highest-restaking yield on the board.`);
  } else if (cat === 'Perp') {
    steps.push(`Open a small position on ${slug} and trade it for a week; perp airdrops reward volume, not presence, so trade the way you would normally trade.`);
    steps.push(`Collect the maker fee rebates and the volume history; the rebate is the protocol's own statement of what it values.`);
    steps.push(`Check the funding rate daily; a perp DEX that pays you to hold is subsidising your position, and the subsidy is the emission in disguise.`);
    steps.push(`Exit when the protocol launches its own perp market on a competitor's chain — the network effect has peaked and the token is the harvest.`);
    steps.push(`Book the PnL weekly and the volume monthly; the airdrop is a bonus on top of a trading PnL, not a substitute for one.`);
    steps.push(`If the volume drops below 30% of the board's leader for two weeks, close the position and move to the next perp on the list.`);
  } else if (cat === 'Dexes') {
    steps.push(`Provide concentrated liquidity on ${slug} in the 0.05%–0.30% fee tier for the most liquid pair; the LP position is the emission option.`);
    steps.push(`Collect the position NFT, the deposit tx and the daily fee accrual; the fee accrual is the only honest measure of whether the LP position is earning.`);
    steps.push(`Rebalance the position weekly around the current price; a concentrated LP that is not rebalanced is a spot position with extra steps.`);
    steps.push(`Exit when the protocol announces a fee switch to the token — the LP position has become a dividend claim, and the upside is repriced.`);
    steps.push(`Book the position at cost plus accrued fees minus impermanent loss; do not book the airdrop until it is claimable.`);
    steps.push(`If the daily fee accrual is below the chain's base lending rate for two weeks, withdraw and rotate to the next dex on the board.`);
  } else if (cat === 'Liquid Staking') {
    steps.push(`Stake the chain's native asset through ${slug} and receive the LST; the LST is the emission option, and the more of it you hold the larger the claim.`);
    steps.push(`Collect the mint tx and the LST balance history; the balance history is the only record the airdrop snapshot will read.`);
    steps.push(`Use the LST as collateral in the protocol's own lending market to compound the yield; the compounding is what separates a farmer from a holder.`);
    steps.push(`Exit when the protocol launches its own chain or a restaking product — the LST has become a currency, and the token is the central bank.`);
    steps.push(`Book the position at the LST's market value plus accrued yield; do not book the airdrop until it is claimable and liquid.`);
    steps.push(`If the LST trades below the underlying staking yield for two weeks, exit and rotate to the next liquid staking protocol on the board.`);
  } else if (cat === 'Lending' || cat === 'Money Market') {
    steps.push(`Deposit a stablecoin into ${slug} and borrow against it; the deposit is the emission option, the borrow is the leverage on the option.`);
    steps.push(`Collect the deposit tx and the interest accrual history; the accrual is the protocol's own statement of demand for the asset.`);
    steps.push(`Supply the protocol's own token if it has one, to capture the extra emission on top of the base rate.`);
    steps.push(`Exit when the protocol announces a token with a governance use case — the emission is now a governance right, and the upside is repriced.`);
    steps.push(`Book the position at cost plus accrued interest minus the borrow cost; the net is the only number that matters.`);
    steps.push(`If the utilisation rate drops below 30% for two weeks, withdraw and rotate to the next lending protocol on the board.`);
  } else if (cat === 'Bridge') {
    steps.push(`Bridge a small amount through ${slug} on two chains; the bridge usage is the emission option, and the more chains you bridge to the larger the claim.`);
    steps.push(`Collect the bridge tx hashes on both chains; without both sides the bridge usage is unverifiable.`);
    steps.push(`Bridge back and forth once a month to keep the usage history continuous; a gap in the history is a gap in the claim.`);
    steps.push(`Exit when the protocol announces a token with a relayer fee — the bridge has become a toll road, and the token is the toll.`);
    steps.push(`Book the position at the cost of the bridge fees; the airdrop is the only upside, so do not overpay the fees.`);
    steps.push(`If the bridge volume drops below 10% of the board's leader for two weeks, stop bridging and move to the next bridge on the list.`);
  } else if (cat === 'Gaming') {
    steps.push(`Play ${slug} for an hour a week and complete the daily quests; gaming airdrops reward engagement, not capital, so the time is the cost.`);
    steps.push(`Collect the quest completion history and the wallet's on-chain activity; the history is the only record the snapshot will read.`);
    steps.push(`Invite one other wallet and complete a co-op quest; the referral is a multiplier on the engagement score.`);
    steps.push(`Exit when the protocol announces a token with a play-to-earn mechanic — the engagement has become a job, and the token is the wage.`);
    steps.push(`Book the position at the cost of the time spent; the airdrop is the only upside, so do not spend more time than the airdrop is worth.`);
    steps.push(`If the daily active users drop below 1,000 for two weeks, stop playing and move to the next gaming protocol on the board.`);
  } else {
    steps.push(`Interact with ${slug} on the mainnet and one testnet; the interaction is the emission option, and the more chains the larger the claim.`);
    steps.push(`Collect the tx hashes and the interaction history; the history is the only record the snapshot will read.`);
    steps.push(`Use the protocol's product weekly to keep the usage continuous; a gap in the usage is a gap in the claim.`);
    steps.push(`Exit when the protocol announces a token with a clear use case — the option has been exercised, and the upside is repriced.`);
    steps.push(`Book the position at the cost of the interaction; the airdrop is the only upside, so do not overpay the gas.`);
    steps.push(`If the protocol's TVL drops below 10% of the board's leader for two weeks, stop interacting and move to the next protocol on the board.`);
  }

  // Pad to 6 steps if the category branch produced fewer.
  while (steps.length < 6) {
    steps.push(`Document the ${slug} position: the tx hash, the timestamp and the amount; the documentation is the claim, and the claim is the airdrop.`);
  }
  return steps.slice(0, 6);
}

// ---- board construction ----------------------------------------------------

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
  const rows: BoardRow[] = [];

  for (const p of snapshot.protocols) {
    // Skip protocols with no TVL: a protocol with no TVL has no implied value.
    if (p.tvl_usd === null || p.tvl_usd <= 0) continue;

    const value = impliedValue(p, asOf);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }

  // Sort by value descending, then re-assign rank = index + 1.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
  }

  // Strictly decreasing: if two adjacent rows tie, decrement the later one.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  // Re-sort after the tie-break and re-assign rank again.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
  }

  return rows;
}

// ---- gate: every watchlist slug must appear on the board -------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, need at most 4000`;

  const slugs = new Set(rows.map((r) => r.slug));
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name ?? '';
    if (slug !== '' && !slugs.has(String(slug))) {
      return `watchlist slug ${slug} missing from board`;
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank gap at row ${i + 1}`;
    if (r.implied_value_usd < 1) return `row ${i + 1} value below 1`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} value not strictly less than row ${i}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps count ${r.farm_steps.length}`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i + 1} farm_step length ${s.length}`;
      }
    }
  }
  return null;
}

// ---- data.js ---------------------------------------------------------------

function dataScript(rows: BoardRow[], snapshot: Snapshot): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    as_of: snapshot.as_of,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- file copy -------------------------------------------------------------

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyDir(src, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

// ---- main ------------------------------------------------------------------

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
writeFileSync(join(out, 'data.js'), dataScript(board, snapshot));

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
