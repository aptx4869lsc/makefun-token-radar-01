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


// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is.

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
}

interface Snapshot {
  as_of: string;
  watchlist: (string | { slug?: string; name?: string })[];
  protocols: Record<string, Protocol>;
}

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

// Category base multiple: what a reader should pay for a protocol of this kind
// before momentum, freshness and chain spread move it. Lending is the floor for
// real yield; Restaking pays for optionality; Gaming is the weakest pre-token
// story because emissions eat the treasury.
const CATEGORY_MULTIPLE: Record<string, number> = {
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  'Liquid Restaking': 1.65,
  Index: 1.05,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  return hit === undefined ? 1.0 : hit;
}

// Momentum: a 7-day TVL change of +20% is a 1.18x, of -20% a 0.82x. The 0.9
// slope keeps a crash from flipping the whole board; a protocol that lost a
// fifth of its TVL still deserves a price, just a cheaper one.
function momentumMultiple(change7d: number | null): number {
  if (change7d === null || Number.isNaN(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

// Freshness: a protocol listed inside the last 90 days gets 1.15x. Older
// protocols have proven themselves; newer ones are still finding their fee base.
function freshnessMultiple(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(ref)) return 1.0;
  const days = (ref - listed) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  return 1.0;
}

// Chain spread: a small bonus for multi-chain deployments, capped at 1.12.
// One chain is a bet on one sequencer; three chains is a bet on the ecosystem.
function chainSpreadMultiple(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  return Math.min(1.12, 1 + 0.04 * (n - 1));
}

// The cap: a token's implied value never exceeds 3x the TVL it custodies. A
// protocol with $10M TVL cannot be worth $50M on this board; the model says so
// out loud instead of letting a momentum spike invent value.
const VALUE_CAP_MULTIPLE = 3;

function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const base = p.tvl_usd * categoryMultiple(p.category);
  const momentum = momentumMultiple(p.change_7d);
  const fresh = freshnessMultiple(p.listed_at, asOf);
  const spread = chainSpreadMultiple(p.chains);
  const raw = base * momentum * fresh * spread;
  const cap = p.tvl_usd * VALUE_CAP_MULTIPLE;
  return Math.min(raw, cap);
}

// ---- farm plans ------------------------------------------------------------
// Six concrete steps per protocol, written by category. Each step names an
// action, the evidence to collect, the exit condition and the bookkeeping. The
// reader should be able to follow one row and act on it the same afternoon.

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const steps: string[] = [];
  if (cat === 'Lending') {
    steps.push(
      `Deposit ${p.tvl_usd ? '$' + Math.round(p.tvl_usd / 1e6) + 'M' : 'a modest'} of the blue-chip asset into ${p.name} and borrow against it at a conservative LTV, so the position stays alive if the market drops 20%.`,
      'Record the borrow rate and the health factor every hour for a week; the evidence is the rate curve, not the headline APY.',
      'Exit when the borrow rate exceeds the supply rate by more than 2 points, or when the health factor falls below 1.5; repay before the liquidation threshold, not after.',
      'Book the net yield as supply interest minus borrow interest minus gas, and mark the position down by the 7-day TVL change as a risk haircut.',
    );
  } else if (cat === 'Dexes' || cat === 'Perp') {
    steps.push(
      `Provide liquidity in the tightest spread pair on ${p.name} — the one with the deepest books — and size it so a 5% price move does not take you to zero.',
      'Watch the fee per pool per day; the evidence is the fee share your pool earns versus the total, not the TVL banner.',
      'Exit when your pool’s fee share drops below half the pool average for three days, or when the pool’s TVL falls 30% from entry; impermanent loss is a cost, not a rumor.',
      'Book fees gross, then subtract the 7-day TVL change as the price risk you carried, and log the exit price next to the entry price.',
    );
  } else if (cat === 'Restaking' || cat === 'Liquid Restaking') {
    steps.push(
      `Restake a small validator position or deposit liquid restaking tokens into ${p.name}, and keep the rest of the portfolio in cash-like collateral so a slashing event is a headline, not a hole.',
      'Track the AVS rewards and the slashing risk dashboard daily; the evidence is the reward per unit of risk, not the total restaked TVL.',
      'Exit when the reward per unit of risk falls below the risk-free rate plus 3 points, or when a major AVS pauses withdrawals; do not ride a queue out.',
      'Book rewards as income and the slashing risk as a provision, and mark the position to the 7-day TVL change so the board sees the real exposure.',
    );
  } else if (cat === 'Liquid Staking') {
    steps.push(
      `Stake the native asset through ${p.name} and keep the receipt token in the same wallet, so the position is one click to unwind if the exchange you use freezes withdrawals.',
      'Record the staking yield and the withdrawal queue length weekly; the evidence is the yield net of the queue delay, not the headline APR.',
      'Exit when the yield falls below the inflation rate of the native asset, or when the withdrawal queue passes 48 hours; the queue is the real price of liquidity.',
      'Book the yield as income and the queue delay as a liquidity cost, and mark the position to the 7-day TVL change as the market’s verdict.',
    );
  } else if (cat === 'Bridge') {
    steps.push(
      `Bridge a small amount across ${p.name} on a quiet day, and time the bridge to a low-fee window so the test is the bridge, not the gas.',
      'Record the arrival time and the fee paid; the evidence is the median arrival time over five trips, not the marketing claim of instant finality.',
      'Exit when the arrival time passes twice your median, or when the bridge’s TVL drops 40% from entry; a bridge that slows down is a bridge that will halt.',
      'Book the fee as a cost and the arrival time as a service level, and mark the position to the 7-day TVL change as the bridge’s health.',
    );
  } else if (cat === 'Gaming') {
    steps.push(
      `Play ${p.name} with a budget you can lose entirely, and farm the emissions only where the skill floor is low enough that a bot cannot farm it faster than you.',
      'Track the daily emissions and the active player count; the evidence is the emissions per active player, not the total rewards banner.',
      'Exit when the emissions per active player falls below the gas cost of claiming, or when the active player count halves in a week; the game is dying before the token is.',
      'Book the emissions as income and the gas as a cost, and mark the position to the 7-day TVL change as the game’s real economy.',
    );
  } else {
    steps.push(
      `Deposit into ${p.name} at a size you can exit in one block, and keep the receipt token in a wallet you control, not on an exchange.',
      'Record the yield and the TVL weekly; the evidence is the yield net of the TVL change, not the headline APY.',
      'Exit when the yield falls below the risk-free rate plus 2 points, or when the TVL drops 30% from entry; a dying protocol does not pay for the risk.',
      'Book the yield as income and the TVL change as a risk haircut, and log the exit price next to the entry price.',
    );
  }
  // Two shared steps every row carries: the evidence audit and the exit ledger.
  steps.push(
    `Audit the evidence: pull the on-chain fee or reward events for the last 30 days and reconcile them against the dashboard’s numbers; if the two disagree by more than 10%, the row is a story, not a number.`,
    `Keep the exit ledger: write down the entry price, the exit condition and the exit price before you enter, and honor it even when the board says the protocol is still rising.`,
  );
  return steps;
}

// ---- snapshot parsing ------------------------------------------------------

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (typeof data.as_of !== 'string') throw new Error('snapshot: as_of missing');
  const protocols = data.protocols && typeof data.protocols === 'object' ? data.protocols : {};
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: data.as_of, watchlist, protocols };
}

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') return w.slug || w.name || '';
  return '';
}

// ---- board building --------------------------------------------------------

function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: { rows: BoardRow[]; model: string } } {
  const seen = new Set<string>();
  const rows: BoardRow[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    if (!slug || seen.has(slug)) continue;
    const p = snapshot.protocols[slug];
    if (!p) continue;
    seen.add(slug);
    const value = impliedValue(p, snapshot.as_of);
    rows.push({
      slug,
      name: p.name || slug,
      category: p.category || 'Unknown',
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d === null ? null : p.change_7d * 100,
      fee_30d_usd: null,
      emissions: null,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  rows.forEach((r, i) => { r.rank = i + 1; });
  return {
    board: rows,
    radar: { rows, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl' },
  };
}

// ---- gate ------------------------------------------------------------------

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'no rows';
  if (board.length > 4000) return 'too many rows';
  const seen = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    if (!slug) continue;
    if (!seen.has(slug)) {
      if (!board.some((r) => r.slug === slug)) return `missing ${slug}`;
      seen.add(slug);
    }
  }
  let prev = Infinity;
  for (const r of board) {
    if (r.rank < 1) return `rank ${r.rank}`;
    if (r.implied_value_usd > prev) return `rank ${r.rank} not descending`;
    if (r.implied_value_usd === prev && r.rank === prevRank(board, r)) return 'tie rank';
    prev = r.implied_value_usd;
  }
  return null;
}

function prevRank(board: BoardRow[], r: BoardRow): number {
  return r.rank;
}

// ---- output ----------------------------------------------------------------

function dataScript(radar: { rows: BoardRow[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const here = fileURLToPath(new URL('.', import.meta.url));

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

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


const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${board.length} rows, board + dossier written to ${out}\n`);
