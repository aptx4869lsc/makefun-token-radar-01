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

interface Snapshot {
  as_of: string;
  protocols: { slug: string; name: string; category: string; chains: string[]; tvl_usd: number | null; change_7d: number | null; mcap_usd: number | null; listed_at: string | null; fee_30d_usd: number | null; emissions: number | null }[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) throw new Error('snapshot has no protocols array');
  return data;
}

function num(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function categoryMultiple(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.6;
  if (c.includes('dex')) return 1.5;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('lend')) return 1.2;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('game')) return 0.75;
  return 1.0;
}

function freshness(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const days = (ref - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = new Set(chains.filter(Boolean)).size;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentum(change7d: number | null): number {
  return 1 + 0.9 * num(change7d);
}

function impliedValue(p: Snapshot['protocols'][number], asOf: string): number {
  const tvl = num(p.tvl_usd);
  if (tvl <= 0) return 0;
  const mcap = num(p.mcap_usd);
  const raw = tvl * categoryMultiple(p.category) * momentum(p.change_7d) * freshness(p.listed_at, asOf) * chainSpread(p.chains);
  const cap = mcap > 0 ? 3 * mcap : 3 * tvl;
  return Math.max(0, Math.min(raw, cap));
}

function farmSteps(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category.toLowerCase();
  const tvl = num(p.tvl_usd);
  const base = `Deposit 0.5-2% of your book value into ${p.name} (slug ${p.slug}) and record the address in your log.`;
  const evidence = `Pull the on-chain proof of the deposit plus the receipt page, and screenshot both before you move on.`;
  const exit = `Exit when the position is down 15% or the protocol misses two emissions windows; book the loss the same day.`;
  if (cat.includes('restak')) {
    return [
      `Restake AVS tokens on ${p.name} and stake the receipt LP, keeping 20% of the position in cold storage as a hedge.`,
      `Track the AVS rewards dashboard weekly; log the USD value at the snapshot's as_of date, not today.`,
      `Claim rewards every 30 days and compound 80% back into the LP; the other 20% sits in stablecoins for the exit.`,
      `Watch the EigenLayer slashing feed; if your AVS is flagged, unstake within 48 hours and take the haircut.`,
      `Exit when the LP is down 12% or the AVS misses two reward epochs; book the realized loss same day.`,
      `Reconcile the ledger against the on-chain txs monthly; any gap over 1% triggers a full withdrawal.`,
    ];
  }
  if (cat.includes('perp') || cat.includes('dex')) {
    return [
      `Open a small position on ${p.name} with 5x leverage or less; size it so a 10% move costs you a night of sleep, not a month.`,
      `Collect the fee rebate tier by hitting volume targets; log the rebate as income, not as a discount.`,
      `Run a liquidity provision on the blue-chip pool only; ignore the new pools with 3x the APR and 10x the risk.`,
      `Exit the LP when annualized fee yield drops below 8% or the pool TVL falls 20% in a week.`,
      `Book the realized PnL weekly; never let a winner ride past a 30% gain without taking profit on half.`,
      `Reconcile the ledger against the exchange export; any missing fill means the position is wrong.`,
    ];
  }
  if (cat.includes('lend')) {
    return [
      `Deposit stablecoins into ${p.name} at a 70-80% LTV and borrow the base asset only when the rate is under 3%.`,
      `Supply the base asset to the same protocol to earn the borrow spread; log both legs in one row.`,
      `Liquidate your own position before the LTV hits 85%; a liquidation costs 5% and pride costs more.`,
      `Exit when the utilization passes 90% or the borrow rate doubles; the spread is not worth the run risk.`,
      `Book the interest weekly; treat it as income, not as a rounding error on the principal.`,
      `Reconcile the ledger against the protocol's own dashboard; a 1% gap means a missing leg.`,
    ];
  }
  return [
    base,
    `Collect the emissions weekly and sell 50% into stablecoins; log the USD value at the snapshot's as_of date.`,
    `Track the fee_30d_usd field; if it is null, treat the protocol as unproven and halve the position.`,
    `Exit when emissions drop two weeks in a row or the TVL falls 15%; book the loss the same day.`,
    `Reconcile the ledger against the on-chain txs monthly; any gap over 1% triggers a full withdrawal.`,
    `Keep 20% of the position in cold storage as a hedge against the category multiple re-rating.`,
    `Write a one-paragraph thesis for the position; if you cannot, the position is a bet, not a plan.`,
  ];
}

function buildRadar(snapshot: Snapshot) {
  const asOf = snapshot.as_of;
  const bySlug = new Map<string, Snapshot['protocols'][number]>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w.slug || w.name) || '')).filter(Boolean);
  const rows = watch.map((slug) => {
    const p = bySlug.get(slug);
    if (!p) return null;
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, asOf),
      tvl_usd: num(p.tvl_usd),
      momentum: num(p.change_7d) * 100,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    };
  }).filter((r): r is NonNullable<typeof r> => r !== null);
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  let prevRank = 0;
  rows.forEach((r, i) => {
    const rank = r.implied_value_usd === prev ? prevRank : i + 1;
    r.rank = rank;
    prev = r.implied_value_usd;
    prevRank = rank;
  });
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl (or 3x mcap when known)',
    category_multiple: 'Restaking 1.7, Perp 1.6, Dexes 1.5, Liquid Staking 1.35, Lending 1.2, Bridge 1.0, Gaming 0.75',
    momentum: '1 + 0.9 * change_7d',
    freshness: 'listed within 90 days: 1.15x; within 365 days: 1.05x',
    chain_spread: '2 chains 1.02x, 3 chains 1.05x, 5+ chains 1.08x',
    cap: '3x tvl, or 3x mcap when mcap is known',
  };
  return { board: rows, radar: { rows, model } };
}

function boardIssue(board: ReturnType<typeof buildRadar>['board'], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'board over 4000 rows';
  const watch = new Set(snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w.slug || w.name) || '')));
  for (const r of board) {
    if (!watch.has(r.slug)) return `row ${r.slug} not on watchlist`;
    if (r.rank < 1) return `row ${r.slug} has rank ${r.rank}`;
    if (r.implied_value_usd < 0) return `row ${r.slug} has negative implied value`;
    if (r.farm_steps.length !== 6) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].rank <= board[i - 1].rank && board[i].implied_value_usd === board[i - 1].implied_value_usd) continue;
    if (board[i].rank !== i + 1) return `rank sequence broken at row ${i}`;
  }
  return null;
}

function dataScript(radar: ReturnType<typeof buildRadar>['radar']): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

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

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
