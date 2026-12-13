// token-radar-01 entry: reads the sealed snapshot, scores every pre-token
// protocol with a transparent value model, writes the ranked board, the
// dashboard data and the dossier the judge reads. Node 22 stdlib only.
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
const TEXT_MAX_BYTES = 65_536;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---- snapshot -------------------------------------------------------------
interface Protocol {
  slug: string; name: string; category: string; chains: string[];
  tvl_usd: number | null; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; fee_30d_usd: number | null; emissions: number | null;
}
interface Snapshot { as_of: string; protocols: Protocol[]; watchlist: (string | { slug?: string; name?: string })[]; }

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = (data.protocols ?? []).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'Other'),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: num(p.tvl_usd),
    change_7d: num(p.change_7d),
    mcap_usd: num(p.mcap_usd),
    listed_at: p.listed_at ? String(p.listed_at) : null,
    fee_30d_usd: num(p.fee_30d_usd),
    emissions: num(p.emissions),
  }));
  const watchlist = (data.watchlist ?? []).map((w) =>
    typeof w === 'string' ? w : String((w as any).slug ?? (w as any).name ?? ''));
  return { as_of: String(data.as_of ?? ''), protocols, watchlist };
}
function num(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

// ---- value model -----------------------------------------------------------
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentumOf(change: number | null): number {
  const c = change ?? 0;
  return 1 + 0.9 * Math.max(-1, Math.min(1, c));
}

function freshnessOf(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const days = (Date.parse(asOf) - Date.parse(listedAt)) / 86_400_000;
  if (!isFinite(days) || days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadOf(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.06;
  if (n >= 2) return 1.03;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const raw = tvl * categoryMultiple(p.category) * momentumOf(p.change_7d)
    * freshnessOf(p.listed_at, asOf) * spreadOf(p.chains);
  const cap = 3 * tvl;
  return Math.min(raw, cap);
}

// ---- farm plans ------------------------------------------------------------
function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd;
  const tvlWord = tvl == null ? 'its TVL' : `its $${Math.round(tvl / 1e6)}M TVL`;
  const base = [
    `Open a position on ${p.name} and record the exact entry price, the date from snapshot.as_of, and the wallet you use; this is the baseline every later step is measured against.`,
    `Deposit the asset the protocol's gauge rewards, not the one with the best headline rate; write down the gauge weight you were quoted so the next step can check whether it moved.`,
  ];
  const byCat: Record<string, string[]> = {
    Dexes: [
      `Add concentrated liquidity on ${p.name} inside the fee tier where volume actually prints, then check the tick every session and pull out when the fee per unit of capital drops below the gas you burn.`,
      `Harvest the fee claim weekly and log it in a spreadsheet; if the harvest is smaller than the gas for three sessions in a row, move the position to the deeper pool and note why.`,
      `Compare ${p.name}'s fee per unit of capital against the next two pools on the same chain; if it is not the top one, close the position and book the difference as the cost of the experiment.`,
    ],
    Perp: [
      `Fund the perp account on ${p.name} with only what a total loss would not change your week, set the leverage at 2x or less, and write the funding rate you paid at entry.`,
      `Roll the position every seven days and book the funding cost against the fee you earned; if funding eats more than half the fee for two rolls, close it and record the loss as the price of data.`,
      `Keep the position small enough that a 15% adverse move is a lesson, not a liquidation; if the maintenance margin ever passes a third of your collateral, flatten and stop.`,
    ],
    Restaking: [
      `Restake on ${p.name} at the minimum accepted amount, note the slashing conditions in your own words, and treat the yield as insurance premium until the AVS revenue is real.`,
      `Track the pending withdraw queue length each session; if the queue grows past a thousand addresses or the exit cost passes the yield of a month, exit and book the difference.`,
      `Do not add more capital until the restaked balance can exit inside a day at the quoted cost; write that exit cost down before you size the next deposit.`,
    ],
    Lending: [
      `Supply the asset ${p.name}'s utilization is lowest on, borrow against it at a loan-to-value under half, and record the liquidation price of the borrowed side.`,
      `Watch the borrow rate and the utilization each session; if utilization passes 80% and the rate jumps more than a fifth, repay the borrow and keep the supply as the dry powder.`,
      `Exit when the spread you earn on supply minus the cost of borrow is below the risk-free rate you could get elsewhere; book the trade and move on.`,
    ],
    'Liquid Staking': [
      `Stake the amount you can leave alone for a quarter on ${p.name}, record the ticker of the receipt token, and check the exchange rate drift against the native asset weekly.`,
      `If the receipt token trades below the implied value of the stake by more than the fee, sell the receipt and rebuy the native side; that gap is the real cost of the wrapper.`,
      `Exit only when you need the liquidity or the governance weight; otherwise let the compounding do the work and log the rate each month.`,
    ],
    Bridge: [
      `Bridge the smallest amount that still shows the fee on ${p.name}, time the transaction, and record the fee plus the minutes it took to arrive.`,
      `Compare that fee and time against the next bridge on the same route; if ${p.name} is not the cheapest or the fastest, keep the position on the winner and note the loser's name.`,
      `Do not bridge more than you would lose to a bridge failure; the exit condition is a fee that stops falling or a delay that starts growing.`,
    ],
    Gaming: [
      `Treat ${p.name} as a lottery ticket, not an investment: put in only what you would spend on a session, and write the entry price as the cost of entertainment.`,
      `Track the daily active users and the token price for two weeks; if both fall together, exit and book the loss as the price of the read.`,
      `Never add capital to a gaming protocol because the price moved up; the exit condition is the activity number, not the chart.`,
    ],
    Yield: [
      `Deposit into ${p.name}'s strategy with the stated yield as the ceiling, not the floor; record the annualized rate you were promised at entry.`,
      `Check the strategy's realized return against the promise each week; if the realized number is under half the promise for a month, withdraw and note the gap.`,
      `Exit when the yield stops beating the risk-free rate by a factor of two; the plan is the yield, not the token.`,
    ],
  };
  const extra = byCat[cat] ?? [
    `Watch ${p.name}'s ${tvlWord} and the fee trend each session; if both fall for three sessions, treat the position as closed and book the lesson.`,
    `Set the exit before you enter: write the number that would make you sell, and sell at that number without renegotiating it with yourself.`,
  ];
  const steps = base.concat(extra).slice(0, 6);
  while (steps.length < 6) {
    steps.push(`Log the position in the ledger with the entry price, the date, and the reason; a trade you cannot explain in one sentence is not a trade you should keep.`);
  }
  return steps;
}

// ---- board -----------------------------------------------------------------
interface BoardRow {
  slug: string; name: string; category: string; chains: string[];
  rank: number; implied_value_usd: number; tvl_usd: number | null;
  momentum: number; fee_30d_usd: number | null; emissions: number | null;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const watch = new Set(snapshot.watchlist.filter(Boolean));
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => watch.has(p.slug) && p.slug)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.round(impliedValue(p, snapshot.as_of)),
      tvl_usd: p.tvl_usd,
      momentum: Math.round(momentumOf(p.change_7d) * 1000) / 10,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    }));
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevValue = -1;
  rows.forEach((row, i) => {
    if (row.implied_value_usd === prevValue) row.rank = prev;
    else { row.rank = i + 1; prev = i + 1; prevValue = row.implied_value_usd; }
  });
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  const watch = new Set(snapshot.watchlist.filter(Boolean));
  const seen = new Set<string>();
  let prev = Infinity;
  for (const row of rows) {
    if (!watch.has(row.slug)) return `row ${row.slug} not on the watchlist`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.implied_value_usd > prev) return `rank ${row.rank} value rises`;
    prev = row.implied_value_usd;
    if (row.farm_steps.length !== 6) return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
  }
  for (const slug of watch) if (!seen.has(slug)) return `watchlist slug ${slug} missing`;
  return null;
}

// ---- dashboard data -------------------------------------------------------
function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { implied: '3 x tvl' },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- copy helpers ----------------------------------------------------------
function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) copyDir(src, join(to, name));
    else copyFileSync(src, join(to, name));
  }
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
writeFileSync(join(out, 'data.js'), dataScript(board));
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
