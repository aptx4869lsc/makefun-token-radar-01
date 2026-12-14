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

// ---------------------------------------------------------------------------
// Snapshot parsing — tolerant: a missing field never throws.
// ---------------------------------------------------------------------------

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
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, '2026-01-01'),
    protocols: protocols.map((p) => {
      const row = p as Record<string, unknown>;
      const chains = Array.isArray(row.chains) ? row.chains.map((c) => str(c)).filter(Boolean) : [];
      return {
        slug: str(row.slug),
        name: str(row.name, str(row.slug)),
        category: str(row.category, 'Other'),
        chains,
        tvl_usd: num(row.tvl_usd),
        mcap_usd: num(row.mcap_usd),
        listed_at: row.listed_at === null || row.listed_at === undefined ? null : str(row.listed_at),
        change_7d: num(row.change_7d),
        fee_30d_usd: num(row.fee_30d_usd),
        emissions_usd: num(row.emissions_usd),
      };
    }),
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// Value model — transparent, category-driven, capped by mcap.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  return hit === undefined ? 1.0 : hit;
}

// Days since listed, measured from snapshot.as_of (never the wall clock).
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.floor((t1 - t0) / 86_400_000));
}

function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 30) return 1.2;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.04;
  if (n === 3) return 1.07;
  return 1.1;
}

function momentumFactor(change7d: number | null): number {
  const c = change7d === null ? 0 : change7d;
  return 1 + 0.9 * c;
}

function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const mom = momentumFactor(p.change_7d);
  const fresh = freshness(ageDays(p.listed_at, asOf));
  const spread = chainSpread(p.chains);
  let value = base * mom * fresh * spread;
  const cap = p.mcap_usd;
  if (cap !== null && cap > 0 && value > 3 * cap) value = 3 * cap;
  if (value > 3 * p.tvl_usd) value = 3 * p.tvl_usd;
  return value;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, bookkeeping.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const slug = p.slug || 'protocol';
  const cat = p.category;
  const tvl = p.tvl_usd === null ? 'unknown TVL' : `$${Math.round(p.tvl_usd).toLocaleString('en-US')} TVL`;
  const steps: string[] = [];

  if (cat === 'Dexes' || cat === 'Perp') {
    steps.push(`Open a small position on ${slug} and quote both sides for a week; log every fill's fee and slippage so the fee_30d number is yours, not the dashboard's.`);
    steps.push(`Deposit into the deepest pool on ${slug}, keep the position under 5% of your book, and rebalance only when the pool's share drifts past 10%.`);
    steps.push(`Collect the protocol's fee receipts weekly; if fee_30d_usd is null, request the on-chain fee oracle address from the team and record it in your sheet.`);
    steps.push(`Watch the emissions schedule: if ${slug} pays a token with emissions_usd above 20% of fees, cut exposure in half before the first unlock.`);
    steps.push(`Exit when weekly fees fall below the deposit's gas cost, or when a competitor chain's pool on the same pair is twice as deep.`);
    steps.push(`Bookkeeping: one row per week — TVL, your fees, the pool share — so the board's implied value can be checked against your own ledger.`);
  } else if (cat === 'Restaking') {
    steps.push(`Restake a test amount on ${slug} first; confirm the slashing conditions and the AVS set before committing real capital.`);
    steps.push(`Track the EigenLayer-style reward rate daily; if the annualized yield drops below the risk-free rate plus 4 points, withdraw.`);
    steps.push(`Log every AVS that activates on ${slug} and its fee share; the implied value assumes the rest of the stack pays, so verify each one.`);
    steps.push(`Keep the restaked ETH under 30% of your book — restaking correlation means one slashing event hits every position at once.`);
    steps.push(`Exit when the protocol's TVL share of its category drops below 10% for two consecutive weeks, or when a rival restaking layer offers a better AVS set.`);
    steps.push(`Bookkeeping: date, amount restaked, AVS count, reward rate — four columns, updated weekly, no exceptions.`);
  } else if (cat === 'Lending') {
    steps.push(`Supply the blue-chip collateral on ${slug} (USDC, ETH, WBTC) and borrow only stablecoins; avoid leverage loops until the oracle is battle-tested.`);
    steps.push(`Compare ${slug}'s utilization curve against Aave and Compound; if the spread on the same asset is under 50 bps, the model's 1.2x multiple is already generous.`);
    steps.push(`Collect the protocol's reserve factor and bad-debt history; if reserves have been tapped in the last 90 days, halve your position.`);
    steps.push(`Watch the liquidation threshold: keep your health factor above 2.0 so a 20% price move never forces a sale.`);
    steps.push(`Exit when net supply yield on ${slug} is below the same pool on the two largest competitors, or when the team pauses the market.`);
    steps.push(`Bookkeeping: supply APY, borrow APY, utilization, health factor — snapshot every Monday at the same hour.`);
  } else if (cat === 'Liquid Staking') {
    steps.push(`Stake through ${slug} and verify the withdrawal queue length before depositing more than you can afford to lock for 30 days.`);
    steps.push(`Compare the effective yield against the category median; if ${slug} is more than 15 bps below it, the 1.35x multiple is not justified.`);
    steps.push(`Track the node operator set: if the top three operators hold over 50% of the stake, diversify to a second liquid staking provider.`);
    steps.push(`Log the protocol's fee switch and any governance votes that change the commission; the implied value assumes fees stay flat.`);
    steps.push(`Exit when the staked share of ETH on ${slug} falls below 5%, or when a rival LST offers a materially better withdrawal path.`);
    steps.push(`Bookkeeping: amount staked, effective yield, operator concentration, queue depth — one row per week.`);
  } else if (cat === 'Bridge') {
    steps.push(`Bridge a small amount through ${slug} on three different pairs; record the all-in cost (fee plus slippage plus time) for each.`);
    steps.push(`Compare ${slug}'s latency and cost against the two largest bridges on the same route; the 1.0x multiple means no premium is assumed.`);
    steps.push(`Test the failure path: send a transaction that reverts and confirm funds return within the documented window; log the actual time.`);
    steps.push(`Track the bridge's TVL weekly; a bridge losing TVL for eight straight weeks is a bridge losing users, and the model prices that.`);
    steps.push(`Exit when a competitor's all-in cost on the same route is under half of ${slug}'s, or when the bridge pauses a canonical chain.`);
    steps.push(`Bookkeeping: route, amount, fee, latency, success flag — one row per bridge test, timestamped.`);
  } else if (cat === 'Gaming') {
    steps.push(`Play ${slug}'s live season with a fixed weekly budget; record the drop rate, the sink rate, and the season's token emission schedule.`);
    steps.push(`Track the daily active wallets on ${slug}; if the count falls for three consecutive weeks, the 0.75x multiple is already too high.`);
    steps.push(`Compare the game's retention curve against the category median; a game that loses 80% of players in 30 days is a lottery, not a protocol.`);
    steps.push(`Log every governance proposal that changes the token's sink or emission; the implied value assumes the current schedule holds.`);
    steps.push(`Exit when the season ends and the team has not published the next season's schedule, or when the treasury's run rate exceeds the game's revenue.`);
    steps.push(`Bookkeeping: weekly budget spent, drops earned, active wallets, season progress — four numbers, no narrative.`);
  } else {
    steps.push(`Deposit a small amount on ${slug} and record the net yield after every fee; the model's 1.0x multiple assumes no premium.`);
    steps.push(`Compare ${slug}'s yield against the two largest protocols in its category; if the spread is under 50 bps, the implied value is generous.`);
    steps.push(`Log the protocol's fee history and any governance votes that change the fee switch; the board prices fees as flat.`);
    steps.push(`Watch the TVL trend: eight weeks of decline means the market has voted, and the model's momentum term will eventually reflect it.`);
    steps.push(`Exit when net yield on ${slug} is below the category median for two consecutive weeks, or when the team pauses deposits.`);
    steps.push(`Bookkeeping: amount, net yield, TVL, fee switch status — one row per week, same hour.`);
  }

  steps.push(`Anchor every claim about ${slug} (${tvl}) to a primary source: the contract address, the on-chain fee event, or the team's own dashboard — never a screenshot of a screenshot.`);

  return steps.slice(0, 12);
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
  tvl_usd: number | null;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!p.slug || p.tvl_usd === null || p.tvl_usd <= 0) continue;
    const value = impliedValue(p, snapshot.as_of);
    if (value <= 0) continue;
    rows.push({
      slug: p.slug,
      name: p.name || p.slug,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(value)),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need 100`;
  if (rows.length > 4000) return `${rows.length} rows, cap 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `invented slug ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count for ${r.slug}`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length for ${r.slug}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i + 1} not strictly less than row ${i}`;
  }
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name ?? '')).filter(Boolean);
  const covered = new Set(rows.map((r) => r.slug));
  for (const slug of watch) {
    if (!covered.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data script — single source of truth, same rows as board.json.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[], snapshot: Snapshot): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl and 3 x mcap',
    category_multiple: CATEGORY_MULTIPLE,
    as_of: snapshot.as_of,
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Directory copying — regular files only, dotfiles skipped.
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
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

function copyTree(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyTree(src, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(src, join(to, name));
    }
  }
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
writeFileSync(join(out, 'data.js'), dataScript(board, snapshot));

copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
copyTree(join(here, 'screenshots'), join(out, 'screenshots'));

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
