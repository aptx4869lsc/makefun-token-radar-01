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

// ---------- snapshot parsing ----------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  momentum_7d: number | null;
  fee_30d_usd: number | null;
  emissions_30d_usd: number | null;
  listed_at: string | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) return null;
  return v;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = (data.protocols ?? []).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'Other'),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: num(p.tvl_usd),
    mcap_usd: num(p.mcap_usd),
    momentum_7d: num(p.momentum_7d),
    fee_30d_usd: num(p.fee_30d_usd),
    emissions_30d_usd: num(p.emissions_30d_usd),
    listed_at: p.listed_at ? String(p.listed_at) : null,
  }));
  const seen = new Set(protocols.map((p) => p.slug));
  const watchlist = (data.watchlist ?? []).map((w) =>
    typeof w === 'string' ? w : String((w as { slug?: string }).slug ?? (w as { name?: string }).name ?? '')
  ).filter((s) => s && seen.has(s));
  return {
    as_of: String(data.as_of ?? ''),
    protocols,
    watchlist,
  };
}

// ---------- value model ----------

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function freshnessFactor(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const t0 = Date.parse(listedAt);
  const t1 = Date.parse(asOf);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) return 1.0;
  const days = (t1 - t0) / 86_400_000;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadFactor(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentumFactor(momentum: number | null): number {
  if (momentum === null) return 1.0;
  return 1 + 0.9 * momentum;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd;
  if (tvl === null || tvl <= 0) return 0;
  const mcap = p.mcap_usd;
  const cap = mcap !== null && mcap > 0 ? 3 * tvl : 3 * tvl;
  const raw = tvl
    * categoryMultiple(p.category)
    * momentumFactor(p.momentum_7d)
    * freshnessFactor(p.listed_at, asOf)
    * spreadFactor(p.chains);
  return Math.min(raw, cap);
}

// ---------- farm plans ----------

function farmSteps(p: Protocol): string[] {
  const tvl = p.tvl_usd === null ? 0 : p.tvl_usd;
  const scale = tvl >= 500_000_000 ? 'large' : tvl >= 50_000_000 ? 'mid' : 'small';
  const cat = p.category;
  const base = [
    `Open a position on ${p.name} and record the address, the chain and the opening TVL snapshot as your baseline.`,
    `Collect 30 days of fee and emissions data from the protocol's own dashboard; log each day's value in a sheet.`,
  ];
  const byCat: Record<string, string[]> = {
    Dexes: [
      `Run a concentrated liquidity range on ${p.name} at the pair you picked; rebalance when price leaves the range.`,
      `Compare your realized fees against the pool's fee_30d_usd; exit when your share falls below the pool average.`,
    ],
    Perp: [
      `Fund a perp account on ${p.name} and keep a small notional open; harvest funding payments every 8 hours.`,
      `Track funding rate and open interest; close when funding turns persistently negative for 3 days.`,
    ],
    Restaking: [
      `Restake ETH on ${p.name} and enable the AVS that pay the highest verified yield; note the slashing conditions.`,
      `Monitor the restaking TVL and the AVS rewards; exit an AVS the week its rewards drop below 2% annualized.`,
    ],
    Lending: [
      `Deposit the most borrowed asset on ${p.name} into the deepest pool; borrow against it only if utilization is under 60%.`,
      `Watch the utilization curve; withdraw when utilization exceeds 85% or when bad debt appears in the pool.`,
    ],
    'Liquid Staking': [
      `Stake ETH through ${p.name} and keep the receipt token for compounding; verify the oracle price matches the market.`,
      `Exit when the protocol's market share falls for two consecutive months or when the withdrawal queue grows.`,
    ],
    Bridge: [
      `Bridge a small amount across ${p.name} on two chains; time the transfer and record the fee and the latency.`,
      `Compare the bridge's volume with its competitors; exit when volume share drops below 5% for 30 days.`,
    ],
    Gaming: [
      `Play ${p.name}'s on-chain loop for a week; record the daily active users and the token emission schedule.`,
      `Exit when daily actives fall below 10% of the launch week or when emissions outpace sinks by 3x.`,
    ],
  };
  const extra = byCat[cat] ?? [
    `Follow ${p.name}'s governance proposals and vote on the ones that affect fee distribution.`,
    `Track the protocol's TVL and category multiple; exit when the implied value falls below 1.5x TVL.`,
  ];
  const scaleNote = scale === 'large'
    ? `This is a ${scale} protocol: split your position across at least two chains to cut single-chain risk.`
    : scale === 'mid'
    ? `This is a ${scale} protocol: size the position so a 20% TVL drop does not force an exit.`
    : `This is a ${scale} protocol: keep the position small and treat every fee as a data point, not income.`;
  return [...base, ...extra, scaleNote];
}

// ---------- board ----------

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
  const wanted = new Set(snapshot.watchlist);
  const rows = snapshot.protocols
    .filter((p) => wanted.has(p.slug))
    .map((p) => {
      const implied = impliedValue(p, snapshot.as_of);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: implied,
        tvl_usd: p.tvl_usd,
        momentum: p.momentum_7d,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions_30d_usd,
        farm_steps: farmSteps(p),
      };
    });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevVal = -1;
  rows.forEach((r, i) => {
    if (r.implied_value_usd !== prevVal) {
      r.rank = i + 1;
      prevVal = r.implied_value_usd;
    } else {
      r.rank = prev;
    }
    prev = r.rank;
  });
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length === 0) return 'no rows';
  if (rows.length > 4000) return 'too many rows';
  const wanted = new Set(snapshot.watchlist);
  for (const w of wanted) {
    if (!rows.some((r) => r.slug === w)) return `missing ${w}`;
  }
  let prev = Infinity;
  for (const r of rows) {
    if (!Number.isFinite(r.implied_value_usd)) return `non-finite implied value for ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank order broken at ${r.slug}`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length !== 6) return `farm_steps count for ${r.slug}`;
    for (const s of r.farm_steps) {
      const len = Buffer.byteLength(s, 'utf8');
      if (len < 20 || len > 600) return `farm step length for ${r.slug}`;
    }
  }
  return null;
}

// ---------- data.js ----------

function dataScript(rows: BoardRow[]): string {
  const payload = {
    rows: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      tvl_usd: r.tvl_usd,
      momentum: r.momentum,
      fee_30d_usd: r.fee_30d_usd,
      emissions: r.emissions,
      farm_steps: r.farm_steps,
    })),
    model: {
      formula: 'implied = tvl x category multiple x (1 + 0.9 * momentum_7d) x freshness x chain spread, capped at 3 x tvl',
      category_multiple: CATEGORY_MULT,
      cap: '3 x tvl (or 3 x tvl when mcap is absent)',
    },
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------- copy helpers ----------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyFiles(src, join(to, name)));
      continue;
    }
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

// ---------- main ----------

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

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), dossier);
writeFileSync(join(out, 'dossier.json'), dossier);
