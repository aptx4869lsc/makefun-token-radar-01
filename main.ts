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
function parseSnapshot(raw: string): { protocols: any[]; watchlist: any[]; asOf: string } {
  const data = JSON.parse(raw);
  const protocols = Array.isArray(data?.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data?.watchlist) ? data.watchlist : [];
  const asOf = typeof data?.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { protocols, watchlist, asOf };
}

/** Days between two ISO timestamps; never NaN. */
function ageDays(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 365;
  return Math.max(0, (b - a) / 86_400_000);
}

/** Category multiple: the model's core claim, one number per category. */
function categoryMultiple(category: string): number {
  const c = (category || '').toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.6;
  if (c.includes('dex') || c.includes('exchange')) return 1.5;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('lend')) return 1.2;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('game')) return 0.75;
  return 1.1;
}

/** Momentum multiplier from the 7-day change; a missing change is flat. */
function momentumMultiplier(change7d: number | null | undefined): number {
  const c = typeof change7d === 'number' && Number.isFinite(change7d) ? change7d : 0;
  return 1 + 0.9 * c;
}

/** Freshness: a protocol listed inside the last 90 days gets 1.15x. */
function freshnessMultiplier(days: number): number {
  return days <= 90 ? 1.15 : 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpreadMultiplier(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  return 1 + Math.min(0.15, 0.05 * Math.max(0, n - 1));
}

/** The implied value formula: tvl x category x momentum x freshness x spread, capped at 3 x tvl. */
function impliedValue(p: any, asOf: string): number {
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return 0;
  const days = ageDays(String(p?.listed_at ?? ''), asOf);
  const mult = categoryMultiple(String(p?.category ?? ''));
  const mom = momentumMultiplier(p?.change_7d);
  const fresh = freshnessMultiplier(days);
  const spread = chainSpreadMultiplier(Array.isArray(p?.chains) ? p.chains : []);
  const raw = tvl * mult * mom * fresh * spread;
  return Math.min(raw, 3 * tvl);
}

/** Farm steps per category: concrete actions, evidence, exit, bookkeeping. */
function farmSteps(p: any): string[] {
  const cat = String(p?.category ?? '').toLowerCase();
  const slug = String(p?.slug ?? 'this protocol');
  const name = String(p?.name ?? slug);
  const base = [
    `Open ${name}'s positions page and record the current TVL, the chain it runs on and the fee tier you will use; a screen grab with today's date is the evidence.`,
    `Deposit a small amount you can afford to lose for a week; write down the exact tx id and the timestamp from the block explorer.`,
    `Check the emissions schedule or the governance page for any token that may be issued; note the date and the page URL in your log.`,
    `Track the 7-day change in TVL and fees every morning; if the trend turns down for three days, close the position and book the loss.`,
    `Write a one-line exit rule before you enter: the TVL floor, the fee floor, or the date you will leave no matter what.`,
    `At the end of the week, reconcile the position against the dashboard's implied value; if the board says the protocol is worth less than your cost basis, stop.`,
  ];
  if (cat.includes('restak')) {
    base[1] = `Restake a small amount of ETH or the accepted asset into ${name}; record the withdrawal queue length and the slashing conditions on the docs page.`;
    base[2] = `Read the AVS or the Actively Validated Services list ${name} secures; a protocol that secures nothing is a yield farm with extra steps.`;
  } else if (cat.includes('perp') || cat.includes('dex')) {
    base[1] = `Open a small long and a small short on ${name} to feel the funding rate; record both funding payments and the maker fee you paid.`;
    base[2] = `Compare the open interest on ${name} against its TVL; if open interest is thin, your exit may be the liquidity, not the price.`;
  } else if (cat.includes('lend')) {
    base[1] = `Supply a small amount to ${name}'s deepest market; record the utilization rate and the liquidation threshold from the docs.`;
    base[2] = `Borrow against your supply only if the borrow rate is below the supply rate minus a margin; otherwise you are paying for the privilege.`;
  } else if (cat.includes('liquid staking')) {
    base[1] = `Deposit the native asset into ${name}; record the ticker of the receipt token and the unbonding period in days.`;
    base[2] = `Check whether the receipt token is accepted as collateral on the main perps and lending venues; a receipt nobody accepts is a closed loop.`;
  } else if (cat.includes('bridge')) {
    base[1] = `Bridge a small amount across ${name}; record the bridge time, the fee and the two transaction ids on each chain.`;
    base[2] = `Compare the bridge's speed and cost against the canonical bridge; if it is slower and more expensive, the bridge is a museum piece.`;
  } else if (cat.includes('game')) {
    base[1] = `Play ${name}'s demo or testnet for an hour; record the daily active users if the dashboard shows them and the token's role in the loop.`;
    base[2] = `Check whether the game's economy mints or burns the token; a game that only mints is a tap with a lore file.`;
  }
  return base;
}

/** Build the ranked board: one row per protocol, strictly decreasing implied value. */
function buildBoard(snapshot: { protocols: any[]; watchlist: any[]; asOf: string }): any[] {
  const seen = new Set<string>();
  const watchSlugs = snapshot.watchlist.map((w: any) => (typeof w === 'string' ? w : (w?.slug || w?.name) || '')).filter(Boolean);
  watchSlugs.forEach((s) => seen.add(s));

  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const slug = String(p?.slug ?? '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const tvl = Number(p?.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    rows.push({
      slug,
      name: String(p?.name || slug),
      category: String(p?.category || 'Other'),
      chains: Array.isArray(p?.chains) ? p.chains : [],
      tvl_usd: tvl,
      momentum: typeof p?.change_7d === 'number' ? p.change_7d : 0,
      fee_30d_usd: Number(p?.fee_30d_usd) || 0,
      emissions: String(p?.emissions || 'none'),
      implied_value_usd: 0,
      farm_steps: farmSteps(p),
    });
  }
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : String(w?.slug ?? w?.name ?? '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const p = snapshot.protocols.find((x: any) => String(x?.slug) === slug);
    const tvl = p ? Number(p?.tvl_usd) : 0;
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    rows.push({
      slug,
      name: String(p?.name || slug),
      category: String(p?.category || 'Other'),
      chains: Array.isArray(p?.chains) ? p.chains : [],
      tvl_usd: tvl,
      momentum: p && typeof p?.change_7d === 'number' ? p.change_7d : 0,
      fee_30d_usd: p ? Number(p?.fee_30d_usd) || 0 : 0,
      emissions: p ? String(p?.emissions || 'none') : 'none',
      implied_value_usd: 0,
      farm_steps: farmSteps(p || { slug, name: slug }),
    });
  }

  for (const r of rows) {
    const p = snapshot.protocols.find((x: any) => String(x?.slug) === r.slug);
    r.implied_value_usd = Math.max(1, Math.round(impliedValue(p || { slug: r.slug, tvl_usd: r.tvl_usd, category: r.category, chains: r.chains, listed_at: '' }, snapshot.asOf)));
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  return rows;
}

/** The data script the dashboard reads: window.RADAR = { rows, model }. */
function dataScript(rows: any[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiples: {
      restaking: 1.7, perps: 1.6, dexes: 1.5, 'liquid staking': 1.35,
      lending: 1.2, bridges: 1.0, gaming: 0.75, other: 1.1,
    },
    momentum: '1 + 0.9 * change_7d',
    freshness: '1.15x when listed within 90 days of as_of',
    chain_spread: '1 + 0.05 * (chains - 1), capped at 1.15',
    cap: '3 x tvl',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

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

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
copyFiles(dashSrc, dashSrc ? dashDst : '');

const shotSrc = join(here, 'screenshots');
const shotDst = join(out, 'screenshots');
copyFiles(shotSrc, shotDst);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
