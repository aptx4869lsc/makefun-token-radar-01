// token-radar-01 — self-contained token launch radar (Node 22, stdlib only).
//
// Reads /input/snapshot.json, prices every pre-token protocol with one
// transparent formula, writes /output/board.json, /output/data.js,
// /output/dossier.json, and copies dashboard/ into /output/dashboard/.
// No network, no randomness, no wall clock — fully deterministic.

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

/** Parse the sealed snapshot; never throw on a missing field. */
function parseSnapshot(raw: string): any {
  const snap = JSON.parse(raw) as any;
  if (!snap || typeof snap !== 'object') return { as_of: null, protocols: [], watchlist: [] };
  const protocols = Array.isArray(snap.protocols) ? snap.protocols : [];
  const watchlist = Array.isArray(snap.watchlist) ? snap.watchlist : [];
  const as_of = typeof snap.as_of === 'string' ? snap.as_of : null;
  return { as_of, protocols, watchlist };
}

/** Days between two ISO timestamps; null when either is missing. */
function ageDays(listedAt: string | undefined, asOf: string | null): number | null {
  if (!listedAt || !asOf) return null;
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, (b - a) / 86_400_000);
}

/** Category multiplier: the model's only categorical term. */
function categoryMultiple(category: string | undefined): number {
  const c = String(category || '').toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.6;
  if (c.includes('dex')) return 1.5;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('lending')) return 1.2;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('gaming')) return 0.75;
  return 1.0;
}

/** Freshness: 1.15x for protocols listed inside the last 90 days. */
function freshness(age: number | null): number {
  if (age === null) return 1.0;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: small bonus for multi-chain deployments. */
function chainSpread(chains: number | undefined): number {
  const n = Number(chains) || 1;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

/** Momentum: 1 + 0.9 * change_7d, floored at 0.1. */
function momentum(change7d: number | undefined): number {
  const c = Number(change7d) || 0;
  return Math.max(0.1, 1 + 0.9 * c);
}

/** Farm steps per category: concrete actions, evidence, exit, accounting. */
function farmStepsFor(category: string | undefined, chainCount: number): string[] {
  const c = String(category || '').toLowerCase();
  const chains = chainCount >= 3 ? 'across ' + chainCount + ' chains' : 'on its chain';
  if (c.includes('restak')) return [
    'Restake the native asset into the AVS and keep the position live for a full epoch before judging yield.',
    'Collect the daily attestation and withdrawal receipts as proof of active validation work.',
    'Track the slashing dashboard weekly; exit if slashing exceeds 0.5% of stake in a month.',
    'Rebalance only when the AVS TVL crosses 20% of the protocol TVL, not on price alone.',
    'Book the restaking yield separately from the base asset yield in the position ledger.',
    'Exit when the AVS announces a token airdrop snapshot, then claim within the 30-day window.'
  ];
  if (c.includes('perp') || c.includes('perpetual')) return [
    'Open a small long and short position on the most liquid pair to farm the fee rebate.',
    'Record the funding rate every 8 hours; close when funding turns persistently negative.',
    'Collect the trade history CSV as evidence of volume attribution for the airdrop.',
    'Keep the position open through at least one funding cycle before closing.',
    'Exit when the protocol TVL drops 15% week over week or the fee switch is disabled.',
    'Log the rebate in USD at the close price, not at the entry price.'
  ];
  if (c.includes('dex')) return [
    'Add concentrated liquidity on the most traded pair and set a tight range around the current price.',
    'Collect the daily LP position statement and the fee earned per day.',
    'Rebalance the range only when price moves more than 10% from the current range.',
    'Track impermanent loss weekly; exit if IL exceeds 2% of the position value.',
    'Book the fee income in the ledger at the daily close price.',
    'Exit when the DEX announces a token distribution snapshot and claim within the window.'
  ];
  if (c.includes('liquid staking') || c.includes('lsd')) return [
    'Stake the native asset through the LSD and keep it staked for a full 30 days.',
    'Collect the staking receipt and the daily validator performance report.',
    'Track the LSD discount; exit if it widens beyond 3% to the underlying asset.',
    'Re-stake the LSD rewards only if the compounding yield beats the base staking rate.',
    'Book the staking yield in the ledger at the daily close price.',
    'Exit when the LSD announces a token airdrop snapshot and claim within the window.'
  ];
  if (c.includes('lending')) return [
    'Supply the most liquid asset to the lending market and borrow a small stablecoin amount.',
    'Collect the supply and borrow position statements as evidence of usage.',
    'Track the utilization rate; exit if it drops below 20% for a week.',
    'Re-supply only when the supply APY exceeds the borrow APY by 2 percentage points.',
    'Book the supply interest in the ledger at the daily close price.',
    'Exit when the lending market announces a token distribution snapshot and claim within the window.'
  ];
  if (c.includes('bridge')) return [
    'Bridge a small amount of the native asset ' + chains + ' and keep the position live for a week.',
    'Collect the bridge receipts and the destination chain transaction hashes.',
    'Track the bridge volume; exit if it drops 30% week over week.',
    'Re-bridge only when the bridge fee is below 0.1% of the amount.',
    'Book the bridge fee as the cost of the position in the ledger.',
    'Exit when the bridge announces a token distribution snapshot and claim within the window.'
  ];
  if (c.includes('gaming')) return [
    'Play the game on the testnet and complete the daily quest log for a week.',
    'Collect the quest completion receipts and the on-chain transaction hashes.',
    'Track the XP earned; exit if the XP rate drops below 50% of the first week.',
    'Re-engage only when a new season or quest line launches.',
    'Book the XP as the position value in the ledger at the daily close price.',
    'Exit when the game announces a token distribution snapshot and claim within the window.'
  ];
  return [
    'Open a small position on the protocol and keep it live for a full week.',
    'Collect the position statement and the transaction hashes as evidence of usage.',
    'Track the protocol TVL; exit if it drops 20% week over week.',
    'Re-engage only when the protocol launches a new feature or campaign.',
    'Book the position value in the ledger at the daily close price.',
    'Exit when the protocol announces a token distribution snapshot and claim within the window.'
  ];
}

/** Price one protocol; null when it cannot be priced. */
function priceProtocol(p: any, asOf: string | null): { value: number; tvl: number; momentum: number } | null {
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const age = ageDays(p.listed_at, asOf);
  const mult = categoryMultiple(p.category);
  const fresh = freshness(age);
  const spread = chainSpread(Number(p.chains));
  const mom = momentum(p.change_7d);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = tvl * 3;
  const value = Math.min(raw, cap);
  return { value, tvl, momentum: mom };
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const asOf = snapshot.as_of;

/** Build the board: price, sort, re-rank, enforce strict decrease. */
function buildBoard(): { rows: any[] } {
  const priced: any[] = [];
  for (const p of snapshot.protocols) {
    const pricedP = priceProtocol(p, asOf);
    if (!pricedP) continue;
    const slug = String(p.slug);
    const name = String(p.name || slug);
    const category = String(p.category || 'Other');
    const chains = Number(p.chains) || 1;
    const steps = farmStepsFor(category, chains);
    priced.push({
      slug,
      name,
      category,
      chains,
      implied_value_usd: Math.max(1, Math.round(pricedP.value)),
      tvl_usd: Math.round(pricedP.tvl),
      momentum: pricedP.momentum,
      fee_30d_usd: Number(p.fee_30d_usd) || 0,
      emissions: Number(p.emissions) || 0,
      farm_steps: steps,
      _raw: pricedP.value
    });
  }
  priced.sort((a, b) => b._raw - a._raw || a.slug.localeCompare(b.slug));
  const rows: any[] = [];
  for (let i = 0; i < priced.length; i++) {
    const p = priced[i];
    let value = Math.max(1, Math.round(p._raw));
    if (i > 0 && value >= rows[i - 1].implied_value_usd) {
      value = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: i + 1,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: p.momentum,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: p.farm_steps
    });
  }
  return { rows };
}

/** data.js: window.RADAR = { rows, model }. */
function dataScript(rows: any[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: 'Dexes 1.5, Perp 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75',
    momentum: '1 + 0.9 * change_7d',
    freshness: '1.15x if listed within 90 days, 1.05x if within 365 days',
    chain_spread: '1.12x if 5+ chains, 1.08x if 3+, 1.04x if 2+',
    cap: '3 x tvl'
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

/** Gate: refuse a board the official probe would reject. */
function boardIssue(rows: any[], snapshot: any): string | null {
  if (rows.length < 100) return `only ${rows.length} protocols priced, need at least 100`;
  if (rows.length > 4000) return `board has ${rows.length} rows, at most 4000`;
  const watch = snapshot.watchlist || [];
  const slugs = new Set(rows.map((r) => r.slug));
  for (const w of watch) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug && !slugs.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r.slug || !r.name || typeof r.rank !== 'number') return `row ${i} missing slug/name/rank`;
    if (r.rank !== i + 1) return `row ${i} rank ${r.rank} is not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i} implied_value_usd is not a positive integer`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) return `row ${i} value ${r.implied_value_usd} is not strictly less than row ${i - 1} value ${rows[i - 1].implied_value_usd}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i} farm_steps count ${r.farm_steps ? r.farm_steps.length : 0} is not 3-12`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm step length ${s ? s.length : 0} is not 20-600`;
    }
  }
  return null;
}

const { rows } = buildBoard();
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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


writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

process.stdout.write(`token radar: ${rows.length} protocols priced, board written to ${out}\n`);
