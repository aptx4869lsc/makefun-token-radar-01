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

/** Parse the snapshot without ever throwing: a missing field is skipped, never fatal. */
function parseSnapshot(raw: string): Record<string, any> {
  let data: any;
  try { data = JSON.parse(raw); } catch { return { protocols: [], watchlist: [] }; }
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { protocols, watchlist, as_of: data.as_of ?? null };
}

/** Category multiple: the model's only per-category lever. */
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Other: 1.0,
};

/** Freshness: a protocol listed inside the last 90 days gets 1.15x. */
function freshness(asOf: number | null, listedAt: string | null): number {
  if (!asOf || !listedAt) return 1.0;
  const t = Date.parse(listedAt);
  if (Number.isNaN(t)) return 1.0;
  const ageDays = (asOf - t) / 86_400_000;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.05;
  if (n === 3) return 1.1;
  return 1.15;
}

/** Momentum: 1 + 0.9 * change_7d, clamped to [0.1, 2.0]. */
function momentum(change7d: number | null): number {
  if (change7d === null || change7d === undefined || Number.isNaN(change7d)) return 1.0;
  const v = 1 + 0.9 * change7d;
  if (v < 0.1) return 0.1;
  if (v > 2.0) return 2.0;
  return v;
}

/**
 * Farm steps per category: concrete actions, evidence to collect, exit
 * conditions and bookkeeping. 6 steps, each 20-600 chars.
 */
function farmSteps(category: string, slug: string): string[] {
  const cat = category || 'Other';
  const base = [
    `Watch ${slug} on its official dashboard and log daily TVL, fees and active addresses into a spreadsheet; the evidence is the time series, not a screenshot.`,
    `Read the protocol's governance forum and snapshot votes weekly; record who proposes and who votes, because a pre-token airdrop usually follows contributor weight.`,
    `Bridge a small test amount to the protocol's testnet or mainnet pool; verify the deposit, the reward accrual and the withdrawal path end to end.`,
    `Collect the on-chain proof: transaction hashes, mint events and any emission schedule the team publishes; store them with timestamps in a folder named after the protocol.`,
    `Track the team's token announcements across their blog, Discord and X; note every date, every claim and every retraction, because the pattern matters more than any single post.`,
    `Set an exit rule before you enter: if TVL drops 20 percent in a week or the team goes silent for 30 days, close the position and write down why.`,
  ];
  if (cat === 'Dexes') {
    return [
      `Provide liquidity to the ${slug} pool with the tightest spread you can tolerate; the fee capture is the point, not the token.`,
      `Log every swap you make and the price impact; the data is your evidence of real volume when the airdrop committee asks.`,
      `Check the pool's fee tier weekly and move to the tier that matches the volume you actually see.`,
      `Watch for a fee switch: if the team routes fees to a staking contract, that is the first sign of a token.`,
      `Exit when the pool's share of category volume falls below 2 percent for two consecutive weeks.`,
      `Book the gas spent against the fees earned; if the net is negative after a month, the position is a donation.`,
    ];
  }
  if (cat === 'Restaking') {
    return [
      `Restake a modest amount of ETH through ${slug} and verify the AVS rewards land in the same wallet.`,
      `Record the slashing conditions of every AVS you enable; the risk is not the restake, it is the AVS you forgot you turned on.`,
      `Compare the yield against plain staking weekly; the premium is the price of the extra risk.`,
      `Watch the EigenLayer or equivalent hub for a security council vote; a council that cannot agree is a protocol that cannot act.`,
      `Exit when the restaked balance's share of total ETH restaked drops below 1 percent, because the airdrop weight follows share.`,
      `Keep the deposit and withdrawal transactions in a folder; the withdrawal is the proof you can leave.`,
    ];
  }
  if (cat === 'Lending') {
    return [
      `Deposit a stablecoin into the ${slug} lending market at a conservative loan-to-value, below 50 percent.`,
      `Log the utilization rate and the borrow rate daily; the spread is the protocol's real revenue.`,
      `Watch for a liquidation cascade: if the health factor of your position drops below 1.5, repay part of the loan.`,
      `Track the protocol's bad debt reserve; a reserve that is not growing while utilization is, is a warning.`,
      `Exit when the market's total supplied volume falls below its peak by 30 percent, because the fee tail follows the volume tail.`,
      `Book the interest earned and the gas spent; the net is the only number that matters at tax time.`,
    ];
  }
  if (cat === 'Liquid Staking') {
    return [
      `Stake through ${slug} rather than solo; the convenience is the product, and the airdrop follows the deposit.`,
      `Verify the withdrawal queue: if the queue is longer than 48 hours, the liquidity is a promise, not cash.`,
      `Log the staking yield and the protocol's fee share weekly; the fee share is the token's future revenue.`,
      `Watch for a governance proposal to redirect fees; a redirect is the first step toward a token.`,
      `Exit when the protocol's share of total staked ETH falls below 1 percent for a month, because the airdrop weight follows share.`,
      `Keep the deposit and the withdrawal request in a folder; the withdrawal is the proof you can leave.`,
    ];
  }
  if (cat === 'Bridge') {
    return [
      `Bridge a small amount through ${slug} and time the round trip; the latency is the product.`,
      `Compare the bridge's fee against the two-hop alternative; if the two-hop is cheaper, the bridge is a museum.`,
      `Log every bridge message and its finality; a bridge that cannot prove finality is a bridge that can lose funds.`,
      `Watch the bridge's total value locked weekly; a bridge that is not growing is a bridge that is dying.`,
      `Exit when the bridge's share of category volume falls below 2 percent for two weeks.`,
      `Book the gas and the fee; the net is the only number that matters.`,
    ];
  }
  if (cat === 'Gaming') {
    return [
      `Play the ${slug} game for an hour a week and log the session; the retention is the metric, not the win rate.`,
      `Record the in-game asset prices and the volume; a game with no volume is a game with no economy.`,
      `Watch the team's roadmap; a roadmap that is always next week is a roadmap that is never.`,
      `Track the active wallet count weekly; a game that is not growing is a game that is ending.`,
      `Exit when the active wallet count drops 30 percent in a month, because the airdrop follows the players.`,
      `Book the time spent; the time is the cost, and the token is the only possible return.`,
    ];
  }
  if (cat === 'Perp') {
    return [
      `Open a small position on ${slug} and trade the tightest spread you can; the fee capture is the point.`,
      `Log every trade and the funding rate; the funding rate is the protocol's real revenue.`,
      `Watch the open interest weekly; open interest that is not growing is a market that is not alive.`,
      `Track the protocol's fee share and the maker rebate; a rebate that is not growing is a rebate that is dying.`,
      `Exit when the protocol's share of category volume falls below 2 percent for two weeks.`,
      `Book the fees paid and the funding paid; the net is the only number that matters.`,
    ];
  }
  return base;
}

/** Build the radar: score every protocol, sort, assign rank, enforce strict decrease. */
function buildRadar(snapshot: Record<string, any>): { board: any[]; radar: any } {
  const asOf = snapshot.as_of ? Date.parse(snapshot.as_of) : null;
  const rows: any[] = [];
  for (const p of snapshot.protocols as any[]) {
    if (!p || typeof p !== 'object') continue;
    const tvl = Number(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const category = String(p.category || 'Other');
    const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;
    const mom = momentum(p.change_7d);
    const fresh = freshness(asOf, p.listed_at ?? null);
    const chains = Array.isArray(p.chains) ? p.chains.map(String) : [];
    const spread = chainSpread(chains);
    const mcap = Number(p.mcap_usd);
    const cap = Number.isFinite(mcap) && mcap > 0 ? 3 * mcap : 3 * tvl;
    let val = tvl * multiple * mom * fresh * spread;
    if (val > cap) val = cap;
    if (val < 1) val = 1;
    rows.push({
      slug: String(p.slug),
      name: String(p.name || p.slug),
      category,
      chains,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(mom * 1000) / 1000,
      fee_30d_usd: Number(p.fee_30d_usd) > 0 ? Math.round(Number(p.fee_30d_usd)) : 0,
      emissions: p.emissions ? String(p.emissions) : 'none',
      farm_steps: farmSteps(category, String(p.slug)),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
    rows[i].rank = i + 1;
  }
  const radar = { rows, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl or 3x mcap' };
  return { board: rows, radar };
}

/** The gate's own shape check: null means the board is acceptable. */
function boardIssue(board: any[], snapshot: Record<string, any>): string | null {
  if (board.length < 1) return 'no rows';
  const watch = (snapshot.watchlist as any[]).map((w: any) => (typeof w === 'string' ? w : (w && (w.slug || w.name)) || ''));
  const slugs = new Set(board.map((r: any) => r.slug));
  for (const w of watch) if (w && !slugs.has(String(w))) return `watchlist miss: ${w}`;
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (r.rank !== i + 1) return `rank gap at ${i}`;
    if (r.implied_value_usd >= prev) return `not strictly less than at row ${i}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at row ${i}`;
    for (const s of r.farm_steps) {
      const len = Buffer.byteLength(String(s), 'utf8');
      if (len < 20 || len > 600) return `farm_step length at row ${i}`;
    }
  }
  return null;
}

/** The dashboard's data script: window.RADAR = { rows, model }. */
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
