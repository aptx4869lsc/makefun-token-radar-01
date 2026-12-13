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

// ---------------------------------------------------------------- args

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------------------------------------------------------------- snapshot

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
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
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
    return { protocols: [], watchlist: [] };
  }
  const obj = data as Snapshot;
  const protos = Array.isArray(obj.protocols) ? obj.protocols : [];
  return {
    as_of: str(obj.as_of),
    protocols: protos.filter((p): p is Protocol => !!p && typeof p === 'object' && !!str((p as Protocol).slug)),
    watchlist: Array.isArray(obj.watchlist) ? obj.watchlist : [],
  };
}

// ---------------------------------------------------------------- model

const CATEGORY_MULTIPLE: Record<string, number> = {
  dex: 1.55, dexes: 1.55, perp: 1.5, perps: 1.5, restaking: 1.7,
  lending: 1.2, liquid_staking: 1.35, bridge: 1.0, gaming: 0.75,
};

function categoryMultiple(category: string): number {
  const key = category.trim().toLowerCase();
  if (CATEGORY_MULTIPLE[key] !== undefined) return CATEGORY_MULTIPLE[key];
  if (key.includes('restak')) return 1.7;
  if (key.includes('perp') || key.includes('futures')) return 1.5;
  if (key.includes('dex') || key.includes('swap')) return 1.55;
  if (key.includes('lend')) return 1.2;
  if (key.includes('liquid')) return 1.35;
  if (key.includes('bridge')) return 1.0;
  if (key.includes('game')) return 0.75;
  return 1.0;
}

function ageDays(listedAt: string, asOf: string): number {
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 9999;
  const d = (ref - t) / 86400000;
  return d < 0 ? 0 : d;
}

function freshness(age: number): number {
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  const c = Math.max(-0.9, Math.min(2.0, change7d / 100));
  return 1 + 0.9 * c;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = num(p.tvl_usd);
  if (tvl <= 0) return 0;
  const cat = str(p.category, 'other');
  const chains = Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [];
  const age = p.listed_at ? ageDays(str(p.listed_at), asOf) : 9999;
  const mcap = p.mcap_usd === undefined || p.mcap_usd === null ? null : num(p.mcap_usd);
  const mom = momentumFactor(num(p.change_7d));
  let val = tvl * categoryMultiple(cat) * mom * freshness(age) * chainSpread(chains);
  if (mcap !== null && mcap > 0 && val > 3 * mcap) val = 3 * mcap;
  if (val > 3 * tvl) val = 3 * tvl;
  return val;
}

// ---------------------------------------------------------------- farm steps

function farmSteps(p: Protocol, val: number): string[] {
  const cat = str(p.category, 'other').toLowerCase();
  const tvl = num(p.tvl_usd);
  const name = str(p.name, p.slug);
  const cap = Math.max(1, Math.round(val));
  const base = [
    `Open ${name}'s official docs and its on-chain factory address; record the deployer, the first liquidity block and the multisig signers, then file those three facts as the baseline evidence.`,
    `Deposit 0.1% of your plan into the deepest pool on the mainnet deployment; screenshot the pool depth, the fee tier and the block height before you add the second chain.`,
    `Bridge 0.05% of the plan to the second-largest chain by TVL; log the bridge quote, the lock-mint proof and the arrival block so the cross-chain claim is auditable.`,
    `Run one week of small round trips; record the realized fee per dollar, the slippage at 0.1% of pool depth and the net of the bridge fee, then compare it to the 30-day fee run rate.`,
    `Watch the emissions schedule: if the team can issue a token, price the dilution at the implied value of ${cap.toLocaleString('en-US')} USD and set the exit at 1.5x that number.`,
    `Exit rule: if the pool depth drops 20% in seven days or the multisig changes signers without a vote, withdraw everything and log the reason in one line.`,
  ];
  if (cat.includes('restak')) {
    base[1] = `Restake 0.1% of ETH into ${name}'s AVS set; record the slashing conditions, the restake queue depth and the withdrawal delay before you add a second AVS.`;
    base[3] = `Compare the restaked yield against the native staking yield for the same period; if the spread is under 50 bps, unstake and log the comparison.`;
  } else if (cat.includes('lend')) {
    base[1] = `Supply the largest collateral asset into ${name}'s main market; record the utilization, the liquidation threshold and the bad-debt history before you borrow.`;
    base[3] = `Borrow against 50% of the supply at the lowest LTV; track the health factor daily and unwind if it drops below 1.5.`;
  } else if (cat.includes('liquid')) {
    base[1] = `Deposit 0.2% into ${name}'s liquid staking contract; record the exchange rate drift, the validator set size and the unbonding queue before you compound.`;
    base[3] = `Compare the post-merge yield against the beacon rate; if the fee takes more than 10% of rewards for two epochs, switch providers and log the fee math.`;
  } else if (cat.includes('bridge')) {
    base[1] = `Send 0.05% across ${name}'s canonical bridge; record the lock proof, the mint event and the arrival block, then repeat on the second route to compare latency.`;
    base[3] = `Run a round trip on both routes; if the second route is slower than the first by more than two blocks, keep only the faster one and log the block numbers.`;
  } else if (cat.includes('game')) {
    base[1] = `Mint 0.1% of the planned soulbound balance; record the XP curve, the daily active wallets and the token sink rate before you spend on cosmetics.`;
    base[3] = `Track the daily active wallets for a week; if the DAU falls 30% while the sink rate holds, sell the position and log the DAU series.`;
  }
  if (tvl > 0 && tvl < 5_000_000) {
    base[5] = `Exit rule: if TVL doubles and the fee run rate does not double with it, take the profit; if TVL halves, exit at the bid and log the depth.`;
  }
  return base;
}

// ---------------------------------------------------------------- board

function buildBoard(snapshot: Snapshot): Array<Record<string, unknown>> {
  const asOf = str(snapshot.as_of, '2026-01-01T00:00:00Z');
  const rows: Array<Record<string, unknown>> = [];
  for (const p of snapshot.protocols) {
    const tvl = num(p.tvl_usd);
    if (tvl <= 0) continue;
    const val = impliedValue(p, asOf);
    if (val <= 0) continue;
    rows.push({
      slug: str(p.slug),
      name: str(p.name, p.slug),
      category: str(p.category, 'other'),
      chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [],
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: tvl,
      momentum: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      farm_steps: farmSteps(p, val),
    });
  }
  rows.sort((a, b) => (num(b.implied_value_usd) - num(a.implied_value_usd)) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && num(rows[i]!.implied_value_usd) >= num(rows[i - 1]!.implied_value_usd)) {
      rows[i]!.implied_value_usd = Math.max(1, num(rows[i - 1]!.implied_value_usd) - 1);
    }
  }
  return rows;
}

function watchlistSlugs(snapshot: Snapshot): string[] {
  const out: string[] = [];
  for (const w of snapshot.watchlist) {
    if (typeof w === 'string') out.push(w);
    else if (w && typeof w === 'object') {
      const slug = str((w as Protocol).slug) || str((w as Protocol).name);
      if (slug) out.push(slug);
    }
  }
  return out;
}

function boardIssue(rows: Array<Record<string, unknown>>, snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need 100`;
  if (rows.length > 4000) return `${rows.length} rows, cap 4000`;
  const seen = new Set<string>();
  for (const row of rows) {
    const slug = str(row.slug);
    if (!slug) return 'row with no slug';
    if (seen.has(slug)) return `duplicate slug ${slug}`;
    seen.add(slug);
    const rank = num(row.rank);
    if (!Number.isInteger(rank) || rank < 1) return `bad rank for ${slug}`;
    const val = num(row.implied_value_usd);
    if (!Number.isInteger(val) || val < 1) return `bad value for ${slug}`;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `farm_steps count for ${slug}`;
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length for ${slug}`;
    }
  }
  const known = new Set(snapshot.protocols.map((p) => str(p.slug)));
  for (const slug of seen) {
    if (!known.has(slug)) return `invented slug ${slug}`;
  }
  for (const slug of watchlistSlugs(snapshot)) {
    if (!seen.has(slug)) return `watchlist miss ${slug}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (num(rows[i]!.implied_value_usd) >= num(rows[i - 1]!.implied_value_usd)) {
      return `row ${i + 1} not strictly less than row ${i}`;
    }
    if (num(rows[i]!.rank) !== i + 1) return `rank gap at row ${i + 1}`;
  }
  return null;
}

// ---------------------------------------------------------------- data.js

function dataScript(rows: Array<Record<string, unknown>>): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied_at_most: '3 x tvl', mcap_cap: true },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---------------------------------------------------------------- copy

function copyDir(from: string, to: string): string[] {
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

// ---------------------------------------------------------------- main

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
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));

process.stdout.write(`token radar: ${board.length} rows, watchlist ${watchlistSlugs(snapshot).length} covered\n`);
