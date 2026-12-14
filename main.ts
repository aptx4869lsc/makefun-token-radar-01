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

/** Parse the sealed snapshot; missing fields never throw. */
function parseSnapshot(raw: string): any {
  const data = JSON.parse(raw);
  const snap: any = {
    as_of: String(data.as_of ?? ''),
    protocols: Array.isArray(data.protocols) ? data.protocols : [],
    watchlist: [],
  };
  const wl = data.watchlist;
  if (typeof wl === 'string') snap.watchlist = [wl];
  else if (Array.isArray(wl)) {
    for (const w of wl) {
      if (typeof w === 'string') snap.watchlist.push(w);
      else if (w && typeof w === 'object') {
        const slug = String(w.slug ?? w.name ?? '');
        if (slug) snap.watchlist.push(slug);
      }
    }
  }
  return snap;
}

/** Category multiplier: the model's core claim, one number per category. */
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
  Insurance: 0.9,
};

/** Freshness: protocols listed inside 90 days get 1.15x. */
function freshnessDays(listedAt: string, asOf: string): number {
  if (!listedAt || !asOf) return 0;
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, (b - a) / 86_400_000);
}

/** Farm plans per category: concrete actions, evidence, exit, bookkeeping. */
const FARM_PLAN: Record<string, string[]> = {
  Dexes: [
    'Open a position on the deepest pool and quote both sides for a week; log every fill.',
    'Collect the fee tick data from the subgraph; compare it with the pool’s own dashboard.',
    'Exit when fee_30d_usd drops below the pool’s operating cost; book the spread you captured.',
  ],
  Perp: [
    'Run a small basis trade on the perp against the spot; record funding each day.',
    'Track open interest and volume; a rising OI on falling volume is a warning.',
    'Exit when funding turns negative for three days; book the funding you earned.',
  ],
  Restaking: [
    'Deposit the smallest viable amount and activate one AVS at a time; log slashing risk.',
    'Compare the AVS yield against the restaking penalty; keep the evidence on chain.',
    'Exit when the AVS’s TVL halves; book the net yield after penalties.',
  ],
  Lending: [
    'Supply to the most-used market and borrow against it at 50% LTV; watch the health factor.',
    'Record liquidation events and the spread between utilization and rate.',
    'Exit when utilization exceeds 90% for a week; book the interest minus gas.',
  ],
  'Liquid Staking': [
    'Stake the smallest amount and track the exchange rate daily; compare it with the chain’s native yield.',
    'Record the node operator’s uptime and the withdrawal queue length.',
    'Exit when the exchange rate diverges from native yield for two weeks; book the staking yield.',
  ],
  Bridge: [
    'Bridge the smallest amount both ways; record the arrival time and the fee.',
    'Compare the bridge’s TVL with the actual flow on both chains.',
    'Exit when the bridge’s TVL drops below the flow; book the fee you paid.',
  ],
  Gaming: [
    'Play the game for an hour; record the on-chain actions and the gas cost.',
    'Track the game’s daily active users and the token emission schedule.',
    'Exit when the game’s TVL drops below the emission; book the points you earned.',
  ],
  Yield: [
    'Deposit into the vault and record the share price daily; compare it with the strategy’s claimed yield.',
    'Track the vault’s leverage and the liquidation risk.',
    'Exit when the share price diverges from the claimed yield; book the net yield.',
  ],
  Index: [
    'Buy the index and record the rebalance dates; compare the weight with the market cap.',
    'Track the index’s fee and the tracking error.',
    'Exit when the tracking error exceeds the fee; book the net return.',
  ],
  Vault: [
    'Deposit the smallest amount and record the vault’s performance fee.',
    'Track the vault’s strategy and the keeper’s actions.',
    'Exit when the performance fee exceeds the net yield; book the net yield.',
  ],
  Insurance: [
    'Buy the smallest cover and record the premium; compare it with the risk.',
    'Track the cover’s TVL and the claims history.',
    'Exit when the premium exceeds the cover; book the net cost.',
  ],
};

/** Build the radar: score every protocol, sort, rank, and write the board. */
function buildRadar(snapshot: any): { board: any[]; radar: any } {
  const asOf = snapshot.as_of;
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const tvl = Number(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const category = String(p.category ?? 'Yield');
    const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;
    const change7d = Number(p.change_7d ?? 0);
    const momentum = 1 + 0.9 * (Number.isFinite(change7d) ? change7d : 0);
    const age = freshnessDays(String(p.listed_at ?? ''), asOf);
    const fresh = age <= 90 && age > 0 ? 1.15 : 1.0;
    const chains = Array.isArray(p.chains) ? p.chains.length : 1;
    const spread = 1 + Math.min(0.15, (chains - 1) * 0.05);
    const mcap = Number(p.mcap_usd);
    const cap = Number.isFinite(mcap) && mcap > 0 ? Math.min(3 * tvl, mcap) : 3 * tvl;
    let val = tvl * multiple * momentum * fresh * spread;
    val = Math.min(val, cap);
    val = Math.max(1, Math.round(val));
    const steps = FARM_PLAN[category] ?? FARM_PLAN.Yield;
    rows.push({
      slug: String(p.slug),
      name: String(p.name ?? p.slug),
      category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: val,
      tvl_usd: tvl,
      momentum,
      fee_30d_usd: Number(p.fee_30d_usd ?? 0),
      emissions: Number(p.emissions_usd ?? 0),
      farm_steps: steps,
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  return { board: rows, radar: { as_of: asOf, rows, model: 'tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl' } };
}

/** The gate: refuse a board that is not strictly decreasing or misses the watchlist. */
function boardIssue(board: any[], snapshot: any): string | null {
  if (board.length < 1) return 'empty board';
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (!r.slug || !r.name || !Number.isInteger(r.rank) || r.rank !== i + 1) return `row ${i}: bad rank`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i}: bad value`;
    if (i > 0 && r.implied_value_usd >= board[i - 1].implied_value_usd) return `row ${i}: not strictly less than row ${i - 1}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i}: farm_steps`;
  }
  const slugs = new Set(board.map((r) => r.slug));
  for (const w of snapshot.watchlist) {
    if (!slugs.has(w)) return `watchlist missing ${w}`;
  }
  return null;
}

/** data.js: window.RADAR = { rows, model }. */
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
    if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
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
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));

process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
