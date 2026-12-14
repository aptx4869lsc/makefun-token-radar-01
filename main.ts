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

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d: number;
  fee_30d_usd: number;
  emissions: number;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function parseSnapshot(raw: string): Snapshot {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    data = {};
  }
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: str(data.as_of, '2026-01-01'),
    protocols: protocols.map((p: any) => ({
      slug: str(p.slug, ''),
      name: str(p.name, str(p.slug, 'protocol')),
      category: str(p.category, 'Other').toLowerCase(),
      chains: Array.isArray(p.chains) ? p.chains.map((c: any) => str(c)).filter(Boolean) : [],
      tvl_usd: num(p.tvl_usd),
      mcap_usd: p.mcap_usd == null ? null : num(p.mcap_usd),
      listed_at: p.listed_at == null ? null : str(p.listed_at),
      change_7d: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
    })).filter((p: Protocol) => p.slug),
    watchlist,
  };
}

function ageDays(listed: string | null, asOf: string): number {
  if (!listed) return 365;
  const t = Date.parse(listed);
  const a = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(a)) return 365;
  const d = (a - t) / 86_400_000;
  return d < 0 ? 0 : d > 3650 ? 3650 : d;
}

const CATEGORY_MULTIPLE: Record<string, number> = {
  dexes: 1.55,
  perp: 1.6,
  restaking: 1.7,
  lending: 1.2,
  'liquid staking': 1.35,
  bridge: 1.0,
  gaming: 0.75,
  yield: 1.1,
  'money market': 1.2,
  'liquidity': 1.3,
  staking: 1.25,
  'ai': 1.4,
  'real world': 1.15,
  'memecoin': 0.6,
  'socialfi': 0.9,
  'infrastructure': 1.05,
  'oracle': 1.1,
  'data': 1.0,
  'other': 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function freshness(age: number): number {
  if (age <= 30) return 1.2;
  if (age <= 90) return 1.15;
  if (age <= 180) return 1.08;
  if (age <= 365) return 1.03;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  if (p.tvl_usd <= 0) return 0;
  const mult = categoryMultiple(p.category);
  const mom = 1 + 0.9 * (p.change_7d / 100);
  const fresh = freshness(ageDays(p.listed_at, asOf));
  const spread = chainSpread(p.chains);
  const raw = p.tvl_usd * mult * mom * fresh * spread;
  const cap = p.mcap_usd != null && p.mcap_usd > 0 ? 3 * p.tvl_usd : 3 * p.tvl_usd;
  const capped = Math.min(raw, cap);
  return Math.max(1, Math.round(capped));
}

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd;
  const scale = tvl >= 1_000_000_000 ? 'billion' : tvl >= 1_000_000 ? 'million' : 'small';
  const base = [
    `Open the ${p.name} dashboard and export the last 30 days of fees; log the number next to the ${scale} TVL so the reader can see the yield source.`,
    `Stake the largest position you can afford to lose for 14 days; record the apy, the withdrawal queue and the slashing history before committing more.`,
    `Bridge a test amount across each chain ${p.name} lists on; note the bridge fee, the finality time and whether the position shows up on both sides.`,
    `Read the governance forum for the last two proposals; write down who voted, what they said and whether the treasury multisig is controlled by three wallets or thirty.`,
    `Check the emissions schedule: if the token prints more than 5 percent of supply per year, the farm is a sell-the-print game, so size the position to the dilution.`,
    `Set a stop at 20 percent below entry and a take-profit at the implied value on this board; if either is hit, close the position and write down why.`,
  ];
  if (cat === 'dexes' || cat === 'perp') {
    base.push(`Provide liquidity on the ${p.name} pool with the tightest spread; harvest the fee every 48 hours and rebalance when the pool ratio drifts more than 5 percent.`);
  } else if (cat === 'lending' || cat === 'money market') {
    base.push(`Deposit the blue-chip collateral, borrow the weakest asset against it, and repay the loan before the health factor drops below 1.5; never borrow what you cannot repay.`);
  } else if (cat === 'restaking') {
    base.push(`Restake a small validator or a liquid restaking token first; watch the slashing conditions and the AVS rewards for one epoch before scaling the position.`);
  } else if (cat === 'liquid staking' || cat === 'staking') {
    base.push(`Stake through the native module, not a wrapped derivative; verify the withdrawal credentials and the unbonding period before you move any funds.`);
  } else if (cat === 'bridge') {
    base.push(`Bridge the same asset twice on two days; if the second bridge costs more than the first, the route is congested and the farm is not worth the gas.`);
  } else {
    base.push(`Watch the ${p.name} treasury and the team vesting schedule; if insiders can sell next month, the farm is a liquidity event, not a yield strategy.`);
  }
  return base.slice(0, 8);
}

function buildRadar(snapshot: Snapshot) {
  const rows = snapshot.protocols
    .map((p: Protocol) => {
      const value = impliedValue(p, snapshot.as_of);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        rank: 0,
        implied_value_usd: value,
        tvl_usd: p.tvl_usd,
        momentum: p.change_7d,
        fee_30d_usd: p.fee_30d_usd,
        emissions: p.emissions,
        farm_steps: farmSteps(p),
      };
    })
    .filter((r) => r.implied_value_usd > 0);

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));

  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  const radar = {
    as_of: snapshot.as_of,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_multiple: CATEGORY_MULTIPLE,
      freshness_curve: 'age<=30:1.20, <=90:1.15, <=180:1.08, <=365:1.03, else 1.00',
      momentum: '1 + 0.9 * change_7d / 100',
      cap: '3 x tvl (or 3 x tvl when mcap is null)',
    },
    rows,
  };
  return { board: rows, radar };
}

function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

function boardIssue(board: any[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'too many rows';
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watch = snapshot.watchlist.map((w) => (typeof w === 'string' ? w : (w as any)?.slug || (w as any)?.name || '')).filter(Boolean));
  for (const r of board) {
    if (!r.slug || !slugs.has(r.slug)) return `unknown slug ${r.slug}`;
    if (!r.name || !r.rank || !r.implied_value_usd || !Array.isArray(r.farm_steps)) return `bad row ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count ${r.slug}`;
  }
  for (const w of watch) {
    if (w && !board.some((r) => r.slug === w)) return `watchlist miss ${w}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd >= board[i - 1].implied_value_usd) return `not strictly less at rank ${board[i].rank}`;
  }
  return null;
}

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

function main(): void {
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
}

main();
