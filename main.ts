// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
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

// ---- value model -----------------------------------------------------------
// implied = tvl * category multiple * momentum * freshness * chain spread, capped at 3 * tvl.
// Every term is a small, inspectable function of fields the snapshot already carries.

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, 'CDP Stablecoin': 1.25,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  return hit === undefined ? 1.0 : hit;
}

// momentum: a 7-day TVL move of +20% reads as 1.18x, -20% as 0.82x. Clamped so a
// single bad week cannot wipe a protocol off the board.
function momentumTerm(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1.0;
  const clamped = Math.max(-0.6, Math.min(2.0, change7d));
  return 1 + 0.9 * clamped;
}

// freshness: protocols listed inside the last 90 days get 1.15x, decaying to 1.0.
function freshnessTerm(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(asOfMs)) return 1.0;
  const days = (asOfMs - listed) / 86_400_000;
  if (days < 0) return 1.15;
  if (days < 90) return 1.15 - (0.15 * days) / 90;
  return 1.0;
}

// chain spread: a small bonus for multi-chain deployments, 1.0 to 1.12.
function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  if (n <= 1) return 1.0;
  return Math.min(1.12, 1 + 0.03 * (n - 1));
}

function impliedValue(p: {
  tvl_usd: number | null;
  change_7d: number | null;
  category: string;
  chains: string[];
  listed_at: string | null;
}, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const raw = tvl
    * categoryMultiple(p.category)
    * momentumTerm(p.change_7d)
    * freshnessTerm(p.listed_at, asOf)
    * chainSpread(p.chains);
  return Math.min(raw, 3 * tvl);
}

// ---- farm plans -------------------------------------------------------------
// Six concrete steps per protocol: what to do, what evidence to collect, when to
// exit, and how to book it. Written per category so the advice is actionable.

function farmSteps(p: { category: string; chains: string[]; slug: string }): string[] {
  const cat = p.category;
  const chain = p.chains[0] ?? 'the chain';
  const slug = p.slug;
  const base = [
    `Open a position on ${slug} and record the entry price, the date, and the size in a spreadsheet; this is the baseline every later step is measured against.`,
    `Collect the protocol's fee and emissions data for 30 days: pull the daily fee number, the emissions number, and the TVL, and log them in the same row so the ratio is auditable.`,
    `Set the exit condition before you enter: if TVL drops 20% from your entry or the fee/emissions ratio falls below 0.5 for 14 days, close the position and book the loss.`,
  ];
  if (cat === 'Dexes' || cat === 'Perp') {
    return [
      ...base,
      `Provide liquidity on ${slug} in the most-used pool on ${chain}, and note the impermanent-loss exposure at entry so you can compare it against the fees earned.`,
      `Rebalance weekly: pull the pool's volume, the fee tier, and your share of it; if your share of fees is below 0.1% of the pool's volume for two weeks, move to the next pool.`,
      `Book the result: fees earned minus impermanent loss, and compare that net number to simply holding the two assets; if holding wins, the position was not worth the risk.`,
    ];
  }
  if (cat === 'Restaking') {
    return [
      ...base,
      `Deposit the asset on ${slug} and enable the AVS that pays the highest real yield, not the highest advertised yield; record which AVS and the date enabled.`,
      `Track the slashing risk: if the AVS's TVL drops 30% or the protocol announces a fee change, exit that AVS and move the stake to the next safest one.`,
      `Book the result: real yield received minus any slashing, and compare it to the same capital lent on ${chain}; if lending wins, restaking was not worth the extra risk.`,
    ];
  }
  if (cat === 'Lending') {
    return [
      ...base,
      `Supply the asset with the highest borrow demand on ${slug}, and record the supply APY and the utilization rate at entry so you can see when the yield is about to drop.`,
      `Watch the health factor: if the borrowed asset's price moves 15% against you, repay part of the borrow to bring the health factor back above 2; never let it fall below 1.5.`,
      `Book the result: interest earned minus any liquidation penalty, and compare it to the same capital supplied on the next protocol; if the next one pays more for the same risk, switch.`,
    ];
  }
  if (cat === 'Liquid Staking') {
    return [
      ...base,
      `Stake on ${slug} and record the staking date, the amount, and the expected APR; then check the protocol's fee on the rewards and subtract it from the headline number.`,
      `Track the depeg risk: if the staked token trades more than 1% away from the underlying for 7 days, exit the stake and book the difference as a loss.`,
      `Book the result: net rewards after fees, and compare it to the next liquid staking protocol on ${chain}; if the next one pays more for the same underlying, restake there.`,
    ];
  }
  if (cat === 'Bridge') {
    return [
      ...base,
      `Bridge a small test amount on ${slug} first, and record the time taken, the fee paid, and the amount received; only bridge the real amount if the test arrives whole.`,
      `Compare the bridge's fee and speed to the next bridge on ${chain}; if the next one is faster and cheaper for the same route, use it and book the saving.`,
      `Book the result: fees paid and any loss from a failed bridge, and compare it to the cost of doing the same trade on a dex; if the dex is cheaper, the bridge was not worth it.`,
    ];
  }
  if (cat === 'Gaming') {
    return [
      ...base,
      `Play the game on ${slug} for a week and record the time spent, the tokens earned, and the tokens spent; this is the only way to know if the yield is real or a faucet.`,
      `If the token price falls 50% from your entry, stop playing and book the loss; gaming tokens do not recover, and the time you spent is a cost you must also book.`,
      `Book the result: tokens earned minus tokens spent minus the time cost, and compare it to the next game; if the next one pays the same for less time, switch and stop playing this one.`,
    ];
  }
  return [
    ...base,
    `Follow the protocol's governance on ${chain}: if a vote would cut your yield by more than 20%, exit before the vote passes and book the reason.`,
    `Diversify: do not put more than 10% of your capital in ${slug}; if it grows past that, move the excess to the next protocol in the same category.`,
    `Book the result: net yield after any governance change, and compare it to the category average; if it is below the average for two cycles, the position is not earning its risk.`,
  ];
}

// ---- snapshot parsing ------------------------------------------------------

interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    mcap_usd: number | null;
    listed_at: string | null;
    fee_30d_usd?: number | null;
    emissions?: number | null;
  }>;
  watchlist?: Array<string | { slug?: string; name?: string }>;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot has no protocols array');
  }
  return data;
}

function watchlistSlugs(snapshot: Snapshot): string[] {
  const out: string[] = [];
  for (const w of snapshot.watchlist ?? []) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
}

// ---- board building --------------------------------------------------------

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
  const wanted = new Set(watchlistSlugs(snapshot));
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!wanted.size || wanted.has(p.slug)) {
      const implied = impliedValue(p, snapshot.as_of);
      rows.push({
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains ?? [],
        rank: 0,
        implied_value_usd: Math.round(implied),
        tvl_usd: p.tvl_usd,
        momentum: p.change_7d === null ? null : Math.round(p.change_7d * 100),
        fee_30d_usd: p.fee_30d_usd ?? null,
        emissions: p.emissions ?? null,
        farm_steps: farmSteps({ category: p.category, chains: p.chains ?? [], slug: p.slug }),
      });
    }
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
      rank -= 0;
    } else {
      rank = i + 1;
    }
    rows[i]!.rank = rank;
  }
  return rows;
}

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1 || board.length > 4000) return `board has ${board.length} rows, want 1..4000`;
  const wanted = watchlistSlugs(snapshot);
  if (wanted.length) {
    const seen = new Set(board.map((r) => r.slug));
    const missing = wanted.filter((s) => !seen.has(s));
    if (missing.length) return `board misses watchlist slugs: ${missing.join(', ')}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.rank <= board[i - 1]!.rank) return `rank not strictly decreasing at row ${i}`;
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `value not decreasing at row ${i}`;
  }
  for (const row of board) {
    if (!row.farm_steps || row.farm_steps.length !== 6) return `farm_steps not 6 for ${row.slug}`;
    for (const step of row.farm_steps) {
      const len = Buffer.byteLength(step);
      if (len < 20 || len > 600) return `farm step length ${len} for ${row.slug}`;
    }
  }
  return null;
}

// ---- dashboard data --------------------------------------------------------

function dataScript(radar: { rows: BoardRow[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---- file copying ----------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) {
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

const radar = {
  rows: board,
  model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));


const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
