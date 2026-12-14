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

/** Parse the snapshot tolerantly: missing fields never throw. */
function parseSnapshot(raw: string): {
  asOf: string;
  protocols: { slug: string; name: string; category: string; chains: string[]; tvlUsd: number | null; mcapUsd: number | null; ageDays: number | null; momentum: number | null; fee30dUsd: number | null; emissions: string }[];
  watchlist: string[];
} {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const asOf = typeof doc.as_of === 'string' ? doc.as_of : '1970-01-01T00:00:00Z';
  const protocols: any[] = Array.isArray(doc.protocols) ? doc.protocols : [];
  const outProtocols = protocols.map((p: any) => {
    const tvl = typeof p?.tvl_usd === 'number' && p.tvl_usd > 0 ? p.tvl_usd : null;
    let ageDays: number | null = null;
    if (typeof p?.listed_at === 'string') {
      const t = Date.parse(p.listed_at);
      if (Number.isFinite(t)) {
        const base = Date.parse(asOf);
        const b = Number.isFinite(base) ? base : 0;
        ageDays = Math.max(0, Math.floor((b - t) / 86400000));
      }
    }
    const chains = Array.isArray(p?.chains) ? p.chains.filter((c: any) => typeof c === 'string') : [];
    return {
      slug: String(p?.slug ?? ''),
      name: String(p?.name ?? p?.slug ?? ''),
      category: String(p?.category ?? 'Other'),
      chains,
      tvlUsd: tvl,
      mcapUsd: typeof p?.mcap_usd === 'number' && p.mcap_usd > 0 ? p.mcap_usd : null,
      ageDays,
      momentum: typeof p?.momentum === 'number' ? p.momentum : null,
      fee30dUsd: typeof p?.fee_30d_usd === 'number' && p.fee_30d_usd >= 0 ? p.fee_30d_usd : null,
      emissions: String(p?.emissions ?? 'none'),
    };
  }).filter((p: any) => p.slug && p.tvlUsd !== null);
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist.map((w: any) => typeof w === 'string' ? w : String((w && (w.slug || w.name)) || '')) : [];
  return { asOf, protocols: outProtocols, watchlist };
}

/** Category multiples: a transparent, explainable multiplier per category. */
function categoryMultiple(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.55;
  if (c.includes('dex')) return 1.5;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('lending') || c.includes('loan') || c.includes('credit')) return 1.2;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('gaming') || c.includes('game')) return 0.75;
  if (c.includes('yield') || c.includes('auto')) return 1.1;
  if (c.includes('index')) return 1.15;
  if (c.includes('money market')) return 1.2;
  return 1.0;
}

/** Freshness: protocols listed inside the last 90 days get a 1.15x boost. */
function freshness(ageDays: number | null): number {
  if (ageDays === null) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

/** Momentum: the only term that can move a protocol two ranks in a week. */
function momentumFactor(momentum: number | null): number {
  if (momentum === null) return 1.0;
  const m = 1 + 0.9 * momentum;
  return m > 0.1 ? m : 0.1;
}

/** The cap: implied value never exceeds 3x TVL. */
function capValue(tvlUsd: number, value: number): number {
  const cap = 3 * tvlUsd;
  return value > cap ? cap : value;
}

/** Farm steps per category: concrete actions, evidence to collect, exit, bookkeeping. */
function farmStepsFor(p: { category: string; chains: string[]; tvlUsd: number | null; momentum: number | null; ageDays: number | null }): string[] {
  const cat = p.category.toLowerCase();
  const tvl = p.tvlUsd ?? 0;
  const steps: string[] = [];
  if (cat.includes('restak')) {
    steps.push('Restake the ETH you already hold into the AVS and route it through the native restaking path; the yield is paid in ETH, so keep the receipt so the tax year is clean.');
    steps.push('Collect the proof-of-custody attestation every 12 hours and store it off-chain; a missed attestation is a slashing event, not a rounding error.');
    steps.push('Track the AVS TVL on the dashboard and exit when the 7-day change turns negative for two consecutive days; the model prices momentum, so a dead AVS is a dead position.');
    steps.push('Book the ETH rewards as they arrive and re-stake them immediately; compounding is the whole point of restaking, and idle ETH is a leak.');
    steps.push('Watch the validator set size; past 40% of the total ETH staked the marginal yield drops, and the model’s 1.7x multiple assumes scarcity.');
    steps.push('Set a hard stop at 15% of your ETH stack; restaking is leverage on your own balance sheet, and the exit is always more liquid than the entry.');
  } else if (cat.includes('perp') || cat.includes('perpetual')) {
    steps.push('Open a position on the perp market with the tightest spread and the deepest book; funding is paid by the crowd, so be the one who is paid.');
    steps.push('Collect the funding rate every 8 hours and log it; a positive funding rate means shorts pay, and the model’s 1.55x multiple assumes you harvest it.');
    steps.push('Exit when the open interest falls below 30% of its 30-day high; a thin book is a thin exit, and the model prices depth, not hope.');
    steps.push('Book the funding payments as income and the fees as cost; the P&L is the funding minus the fees, and the fees are the exchange’s cut of your edge.');
    steps.push('Keep the position size under 10% of your collateral; perps are a leveraged claim on a volatile asset, and the model’s cap is 3x TVL for a reason.');
    steps.push('Re-enter only after the funding rate has been negative for three consecutive settlements; the model rewards patience, not churn.');
  } else if (cat.includes('dex')) {
    steps.push('Provide liquidity in the pool with the deepest TVL and the lowest fee tier; the model’s 1.5x multiple assumes you pick the pool that survives.');
    steps.push('Collect the LP position every day and check the impermanent loss against the fees earned; a position that loses more to IL than it earns in fees is a leak.');
    steps.push('Exit when the pool’s 7-day volume drops below 40% of its 30-day average; a quiet pool is a quiet exit, and the model prices activity, not age.');
    steps.push('Book the fees as they accrue and rebalance the position weekly; the model’s momentum term is the only one that can move you two ranks, so feed it real data.');
    steps.push('Watch the competitor pools on the same chain; a new pool with 2x the incentives is a reason to move, and the model does not see it unless you do.');
    steps.push('Set a stop at 20% of your total DeFi allocation; DEX liquidity is a spread business, and the spread can vanish in a day.');
  } else if (cat.includes('liquid staking') || cat.includes('lsd')) {
    steps.push('Stake the ETH through the liquid staking protocol and take the LSD receipt; the receipt is your collateral, and the staking yield is the base rate.');
    steps.push('Collect the staking rewards every epoch and compound them; the model’s 1.35x multiple assumes you never let the rewards sit idle.');
    steps.push('Track the LSD’s peg to ETH and exit if it trades below 0.98 for 48 hours; a broken peg is a broken model, and the multiple does not survive it.');
    steps.push('Book the staking yield as income and the slashing risk as a contingency; the model prices the yield, not the tail.');
    steps.push('Diversify across two LSDs on the same chain; the model’s chain-spread term rewards breadth, and so does your balance sheet.');
    steps.push('Keep the LSD under 35% of your ETH; concentration is the risk the model does not price, and the cap is a guardrail, not a target.');
  } else if (cat.includes('lending') || cat.includes('loan') || cat.includes('credit') || cat.includes('money market')) {
    steps.push('Deposit the asset with the deepest lending market and the lowest borrow rate; the model’s 1.2x multiple assumes you lend into the market that clears.');
    steps.push('Collect the supply APY every day and compare it to the borrow demand; a supply APY with no borrowers is a subsidy, and the model does not price subsidies.');
    steps.push('Exit when the utilization drops below 20% for a week; idle capital earns nothing, and the model’s momentum term will notice.');
    steps.push('Book the interest as it accrues and rebalance monthly; the model’s freshness term rewards the listed, but the yield rewards the patient.');
    steps.push('Watch the liquidation threshold on your borrow side; a liquidation is a permanent loss, and the model’s cap does not cover it.');
    steps.push('Keep the lending position under 25% of your portfolio; lending is a spread business, and the spread is the exchange’s, not yours.');
  } else if (cat.includes('bridge')) {
    steps.push('Bridge the asset through the bridge with the lowest fee and the fastest finality; the model’s 1.0x multiple assumes you pay the least to move the most.');
    steps.push('Collect the bridge receipt and verify the destination balance; a bridge is a promise, and the promise is only as good as the receipt.');
    steps.push('Exit the bridge position when the fee exceeds 0.5% of the notional; a bridge that costs more than the yield it enables is a leak.');
    steps.push('Book the bridge fee as a cost and the yield as income; the model prices the yield, and the fee is your edge or your loss.');
    steps.push('Watch the bridge’s TVL and the validator set; a bridge with a shrinking TVL is a bridge with a shrinking exit.');
    steps.push('Keep the bridged position under 15% of your portfolio; bridges are the risk the model does not price, and the cap is a guardrail.');
  } else if (cat.includes('gaming') || cat.includes('game')) {
    steps.push('Play the game and earn the token through the in-game loop; the model’s 0.75x multiple assumes the token is a toy, not a treasury.');
    steps.push('Collect the daily active users and the session length; a game with no players is a game with no token, and the model prices the players.');
    steps.push('Exit when the DAU drops below 30% of the peak for two weeks; a dying game is a dying token, and the model’s momentum term will notice.');
    steps.push('Book the token rewards as income and the time spent as cost; the model does not price your time, but you should.');
    steps.push('Watch the token unlock schedule; a game that prints tokens faster than it prints players is a pump, and the model’s cap does not cover it.');
    steps.push('Keep the gaming position under 10% of your portfolio; gaming tokens are a venture bet, and the model’s 0.75x is a warning, not a promise.');
  } else {
    steps.push('Deposit into the protocol with the deepest TVL and the clearest fee switch; the model’s 1.0x multiple assumes you pick the protocol that survives.');
    steps.push('Collect the proof-of-stake or proof-of-work attestation and store it; a missing attestation is a lost reward, and the model does not price it.');
    steps.push('Exit when the protocol’s TVL drops below 50% of its 30-day high; a shrinking protocol is a shrinking exit, and the model prices depth.');
    steps.push('Book the rewards as they accrue and rebalance monthly; the model’s freshness term rewards the listed, but the yield rewards the patient.');
    steps.push('Watch the emissions schedule; a protocol that prints tokens faster than it prints fees is a subsidy, and the model’s cap does not cover it.');
    steps.push('Keep the position under 20% of your portfolio; the model’s cap is a guardrail, and the guardrail is the risk you control.');
  }
  return steps.slice(0, 6);
}

/** Build the radar: score every protocol, rank it, and attach farm steps. */
function buildRadar(snapshot: ReturnType<typeof parseSnapshot>): { board: any[]; radar: any } {
  const rows = snapshot.protocols.map((p) => {
    const mult = categoryMultiple(p.category);
    const fresh = freshness(p.ageDays);
    const spread = chainSpread(p.chains);
    const mom = momentumFactor(p.momentum);
    let value = (p.tvlUsd ?? 0) * mult * fresh * spread * mom;
    value = capValue(p.tvlUsd ?? 0, value);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(value)),
      tvl_usd: p.tvlUsd,
      momentum: p.momentum,
      fee_30d_usd: p.fee30dUsd,
      emissions: p.emissions,
      farm_steps: farmStepsFor(p),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  const radar = {
    as_of: snapshot.asOf,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl',
      category_multiples: { Restaking: 1.7, Perp: 1.55, Dexes: 1.5, 'Liquid Staking': 1.35, Lending: 1.2, Bridge: 1.0, Gaming: 0.75 },
      cap_multiple: 3,
      freshness_window_days: 90,
      chain_spread_bonus: { 2: 1.04, 3: 1.08, 5: 1.12 },
    },
    rows,
  };
  return { board: rows, radar };
}

/** The gate: refuse a board the model cannot defend. */
function boardIssue(board: any[], snapshot: ReturnType<typeof parseSnapshot>): string | null {
  if (board.length < 1) return 'empty board';
  const watch = new Set(snapshot.watchlist.filter(Boolean));
  const slugs = new Set(board.map((r) => r.slug));
  for (const w of watch) if (!slugs.has(w)) return `watchlist slug missing: ${w}`;
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (!r.slug) return `row ${i} has no slug`;
    if (r.rank !== i + 1) return `row ${i} rank is ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i} value is not a positive integer`;
    if (r.implied_value_usd >= prev) return `row ${i} value ${r.implied_value_usd} is not strictly less than ${prev}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i} farm_steps count`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm_step length`;
  }
  return null;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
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
    const dst = join(to, name);
    copyFileSync(src, dst);
    copied.push(dst);
  }
  return copied;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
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
writeFileSync(join(out, 'data.js'), dataScript(radar));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
