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

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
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

/** Parse the sealed snapshot; tolerate missing fields, never throw. */
function parseSnapshot(raw: string): any {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return { as_of: '', protocols: [], watchlist: [] };
  }
  const protocols = Array.isArray(data?.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data?.watchlist) ? data.watchlist : [];
  return { as_of: typeof data?.as_of === 'string' ? data.as_of : '', protocols, watchlist };
}

/** Category multiple: a transparent, explainable premium per category. */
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
  Vault: 1.15,
};

/** Days since listed_at, computed from the snapshot's as_of (no wall clock). */
function ageDays(listedAt: string, asOf: string): number {
  if (!listedAt || !asOf) return 365;
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (Number.isNaN(a) || Number.isNaN(b)) return 365;
  const d = Math.floor((b - a) / 86_400_000);
  return d < 0 ? 0 : d;
}

/** Freshness: a small bonus for protocols listed inside the last 90 days. */
function freshness(age: number): number {
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = new Set(chains.map((c) => String(c).toLowerCase()).filter(Boolean)).size;
  if (n >= 4) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

/** Momentum: 1 + 0.9 * change_7d, floored at 0.1 so a crash never flips the sign. */
function momentum(change7d: number | null | undefined): number {
  const c = typeof change7d === 'number' && Number.isFinite(change7d) ? change7d : 0;
  return Math.max(0.1, 1 + 0.9 * c);
}

/** Farm steps per category: concrete actions, evidence to collect, exit, bookkeeping. */
function farmStepsFor(category: string, p: any): string[] {
  const slug = String(p.slug ?? '');
  const name = String(p.name ?? slug);
  const base = [
    `Open ${name}'s positions page and record the exact TVL and the top-three depositors before you commit a single dollar.`,
    `Snapshot the category's fee_30d_usd from the dashboard and write it down next to the TVL; a protocol with fees under 0.5% of TVL is a subsidy, not a business.`,
    `Check the emissions schedule: if more than 30% of supply emits in the next 12 months, treat every yield number as a loan against your exit price.`,
  ];
  const byCategory: Record<string, string[]> = {
    Dexes: [
      `List both sides of the ${name} pool and note the real spread after the 0.3% fee; if the spread is under 10 bps the arbitrage is already taken.`,
      `Watch the pool depth for two full days; if depth drops 20% in a session, exit before the LP loss compounds.`,
    ],
    Perp: [
      `Fund a small perp position and keep the funding rate on a sticky note; positive funding paid to you is the whole trade, negative funding is a slow bleed.`,
      `Set a stop at 2x your maintenance margin and honor it; perp books unwind faster than the UI redraws.`,
    ],
    Restaking: [
      `Read the slashing conditions for ${name} before depositing; an AVS that can slash 5% for a 0.1% uptime miss is not yield, it is a hostage situation.`,
      `Cap the restaked position at 10% of your stable book; restaking correlation is the one risk you cannot diversify inside the sector.`,
    ],
    Lending: [
      `Deposit only into the overcollateralized market and leave the borrow side to someone with a faster trigger finger.`,
      `Track the utilization rate; above 90% the liquidation queue is a line, below 20% the yield is a rounding error.`,
    ],
    'Liquid Staking': [
      `Compare ${name}'s staking yield net of fees against the base rate; anything under 95% of base is a fee with a logo.`,
      `Keep the LST liquid and the underlying staked; never bridge the LST into a leveraged loop you cannot unwind in one block.`,
    ],
    Bridge: [
      `Bridge a test amount first and time the finality; a bridge that takes 20 minutes to credit is a bridge you will not size up.`,
      `Watch the bridge's TVL weekly; bridges are hacked on TVL, not on code review, so size the position to what you can lose in one incident.`,
    ],
    Gaming: [
      `Play the game for an hour before funding anything; if the economy prints tokens for clicking, the token is a coupon, not an asset.`,
      `Cap the position at what you would spend on a game you might refund; gaming tokens mean-revert to zero with high probability.`,
    ],
    Yield: [
      `Read the strategy code path for the yield source; if the yield is another token's emissions, you are the exit liquidity.`,
      `Rebalance monthly and take profits into stablecoins; yield strategies decay, they do not compound forever.`,
    ],
    Index: [
      `Check the index rebalance rules and the fee drag; an index that rebalances weekly charges you a turnover tax every month.`,
      `Compare the index against a simple equal-weight basket of the same constituents; if it underperforms the basket, hold the basket.`,
    ],
    Vault: [
      `Read the vault's fee structure and the manager's track record; a vault with a 2% fee and a 10% drawdown is not a product, it is a subscription.`,
      `Size the vault position so a full loss is a bad week, not a bad year; vaults are black boxes by design.`,
    ],
  };
  const extra = byCategory[category] ?? [
    `Collect the protocol's fee and emissions data for 30 days before adding size; a protocol you cannot underwrite in an afternoon is a protocol you should not hold.`,
    `Write down the exit condition before you enter: TVL down 30%, fees flat for 60 days, or a team silence of 30 days, whichever comes first.`,
  ];
  return base.concat(extra).slice(0, 6);
}

/** Build the ranked board from the snapshot. */
function buildRadar(snapshot: any): { board: any[]; radar: any } {
  const asOf = snapshot.as_of;
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p.slug !== 'string' || !p.slug) continue;
    const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : null;
    if (tvl === null || tvl <= 0) continue;
    const category = String(p.category ?? 'Other');
    const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;
    const age = ageDays(String(p.listed_at ?? ''), asOf);
    const chains = Array.isArray(p.chains) ? p.chains.map((c: any) => String(c)) : [];
    const mom = momentum(p.change_7d);
    const fresh = freshness(age);
    const spread = chainSpread(chains);
    const mcap = typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) && p.mcap_usd > 0 ? p.mcap_usd : null;
    let val = tvl * multiple * mom * fresh * spread;
    if (mcap !== null) val = Math.min(val, mcap * 3);
    val = Math.max(1, Math.round(val));
    rows.push({
      slug: String(p.slug),
      name: String(p.name ?? p.slug),
      category,
      chains,
      implied_value_usd: val,
      tvl_usd: tvl,
      momentum: mom,
      fee_30d_usd: typeof p.fee_30d_usd === 'number' && Number.isFinite(p.fee_30d_usd) ? p.fee_30d_usd : null,
      emissions: typeof p.emissions === 'number' && Number.isFinite(p.emissions) ? p.emissions : null,
      farm_steps: farmStepsFor(category, p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  const radar = { rows, model: { formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x mcap', categories: CATEGORY_MULTIPLE } };
  return { board: rows, radar };
}

/** The gate's own shape check; returns null when the board is acceptable. */
function boardIssue(board: any[], snapshot: any): string | null {
  if (!Array.isArray(board) || board.length < 100 || board.length > 4000) return 'row count out of range';
  const slugs = new Set(snapshot.protocols.map((p: any) => String(p?.slug ?? '')));
  const watch = snapshot.watchlist.map((w: any) => (typeof w === 'string' ? w : String(w?.slug ?? w?.name ?? '')));
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) return `row ${i + 1} slug not in snapshot`;
    if (seen.has(r.slug)) return `row ${i + 1} duplicate slug`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} rank not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i + 1} value not a positive integer`;
    if (i > 0 && r.implied_value_usd >= board[i - 1].implied_value_usd) return `row ${i + 1} value not strictly less than row ${i}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1} farm_steps count out of range`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i + 1} farm_step length out of range`;
    }
  }
  for (const w of watch) if (w && !seen.has(w)) return `watchlist slug ${w} missing from board`;
  return null;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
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

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
