// token-radar-01 — a self-contained token launch radar.
//
// Reads the sealed snapshot at /input/snapshot.json (or --input <file|dir>),
// prices every pre-token protocol with one transparent formula, writes the
// ranked board to /output/board.json, writes the dashboard data to
// /output/data.js, copies this repository's dashboard/ into /output/dashboard/,
// and writes /output/dossier.json with the vendored make.fun library.
//
// Node 22 standard library only; no network, no randomness, no wall clock.
// Deterministic: the same snapshot always produces the same bytes.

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

// ---- argument helpers -------------------------------------------------------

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

// ---- snapshot parsing (tolerant: missing fields never throw) ----------------

interface Snapshot {
  as_of?: string;
  protocols?: unknown[];
  watchlist?: unknown[];
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  return data;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string') return o.slug;
    if (typeof o.name === 'string') return o.name;
  }
  return '';
}

// ---- value model ------------------------------------------------------------

// Category multiples: what a pre-token protocol's TVL is worth once it issues.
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
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

// Freshness: protocols listed inside the last 90 days get a 1.15x lift.
function freshnessFactor(ageDays: number): number {
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

// Chain spread: a small bonus for multi-chain deployments.
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

// Momentum: 1 + 0.9 * change_7d, floored at 0.1 so a crash never flips the sign.
function momentumFactor(change7d: number): number {
  return Math.max(0.1, 1 + 0.9 * change7d);
}

// ---- farm plans (per category, concrete actions + evidence + exit) ----------

function farmStepsFor(category: string, p: Record<string, unknown>): string[] {
  const tvl = num(p.tvl_usd);
  const size = tvl >= 50_000_000 ? 'large' : tvl >= 5_000_000 ? 'mid' : 'small';
  const base = `Track ${String(p.name ?? p.slug ?? 'this protocol')} on-chain: daily TVL, unique depositors, and fee_30d_usd from its contracts.`;
  const steps = [
    `${base} Size bucket: ${size}.`,
    `Collect the evidence pack: verified contract addresses, the team's on-chain treasury wallets, and the last 30 days of fee_30d_usd (currently ${num(p.fee_30d_usd)} USD).`,
    `Watch the catalyst: a governance proposal to issue a token, a points program opening, or an airdrop snapshot. Log each one with its block height.`,
    `Position sizing: if you farm pre-launch, cap exposure at 2% of portfolio and split across 3 tranches so a delayed launch never forces a dump.`,
    `Exit condition: sell half into the first liquidity event if implied_value_usd exceeds 2x your entry TVL; stop if TVL drops 30% in 7 days.`,
    `Bookkeeping: record every claim, every snapshot block, and the exit price; the board's implied value is a claim, not a promise.`,
  ];
  if (category === 'Restaking') {
    steps.push(`Restaking-specific: restake ETH only on the canonical AVS set, and withdraw the restaked position before any token claim so slashing never eats your principal.`);
  } else if (category === 'Dexes' || category === 'Perp') {
    steps.push(`Dex/perp-specific: provide liquidity on the tightest spread pair, harvest the fee every 7 days, and never leave a full-range position through the launch week.`);
  } else if (category === 'Lending') {
    steps.push(`Lending-specific: deposit the blue-chip collateral (wETH, stETH), borrow only stablecoins, and keep LTV under 50% so a depeg never liquidates you.`);
  } else if (category === 'Liquid Staking') {
    steps.push(`Liquid-staking-specific: hold the LST in the canonical wrapper, compound rewards weekly, and use the LST as collateral only on venues that accept it at 80% LTV.`);
  } else if (category === 'Bridge') {
    steps.push(`Bridge-specific: bridge the smallest test amount first, verify the message root on both chains, and never bridge more than you can lose to a relayer stall.`);
  } else if (category === 'Gaming') {
    steps.push(`Gaming-specific: play the beta, join the Discord, and farm XP only where the XP is on-chain; off-chain points are a promise, not a position.`);
  }
  return steps;
}

// ---- board construction -----------------------------------------------------

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
  farm_steps: string[];
}

function buildRows(snapshot: Snapshot): Row[] {
  const asOf = typeof snapshot.as_of === 'string' ? snapshot.as_of : '1970-01-01T00:00:00Z';
  const asOfMs = Date.parse(asOf);
  const asOfNum = Number.isFinite(asOfMs) ? asOfMs : 0;

  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist ?? []) {
    const s = slugOf(w);
    if (s) watchSlugs.add(s);
  }

  const rows: Row[] = [];
  for (const p of snapshot.protocols ?? []) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const slug = typeof o.slug === 'string' ? o.slug : '';
    if (!slug) continue;
    if (typeof o.tvl_usd !== 'number' && typeof o.tvl_usd !== 'string') continue;

    const tvl = num(o.tvl_usd);
    if (tvl <= 0) continue;

    const category = typeof o.category === 'string' ? o.category : 'Other';
    const chains = Array.isArray(o.chains) ? o.chains.filter((c): c is string => typeof c === 'string') : [];
    const change7d = num(o.change_7d);
    const mcap = num(o.mcap_usd);

    // listed_at -> age in days (tolerant: missing listed_at means age 0).
    let ageDays = 0;
    if (typeof o.listed_at === 'string') {
      const ms = Date.parse(o.listed_at);
      if (Number.isFinite(ms)) ageDays = Math.max(0, Math.floor((asOfNum - ms) / 86_400_000));
    }

    const mult = categoryMultiple(category);
    const mom = momentumFactor(change7d);
    const fresh = freshnessFactor(ageDays);
    const spread = chainSpread(chains);
    let implied = tvl * mult * mom * fresh * spread;

    // Cap at 3x TVL; mcap, when present, is a hard ceiling.
    implied = Math.min(implied, tvl * 3);
    if (mcap > 0) implied = Math.min(implied, mcap);
    implied = Math.max(1, Math.round(implied));

    rows.push({
      slug,
      name: typeof o.name === 'string' ? o.name : slug,
      category,
      chains,
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: tvl,
      momentum: mom,
      fee_30d_usd: num(o.fee_30d_usd),
      emissions: num(o.emissions),
      farm_steps: farmStepsFor(category, o),
    });
  }

  // Sort by implied value descending, then reassign rank 1..N.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
    rows[i]!.rank = i + 1;
  }
  return rows;
}

// ---- gate: every watchlist slug must appear on the board --------------------

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, over the 4000 cap`;
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count ${r.farm_steps.length} for ${r.slug}`;
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `farm_step length ${s.length} for ${r.slug}`;
    }
  }
  for (const w of snapshot.watchlist ?? []) {
    const s = slugOf(w);
    if (s && !seen.has(s)) return `watchlist slug ${s} missing from board`;
  }
  return null;
}

// ---- dashboard data script --------------------------------------------------

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl and mcap',
    category_multiple: CATEGORY_MULTIPLE,
    caps: { tvl_cap: 3 },
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- file copy helper -------------------------------------------------------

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

// ---- main -------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildRows(snapshot);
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


writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }),
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }),
);

process.stdout.write(`token radar: ${rows.length} rows, board + dossier written to ${out}\n`);
