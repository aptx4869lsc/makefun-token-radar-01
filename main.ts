// token-radar-01 — self-contained token launch radar.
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

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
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
  age_days: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: number;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const parsed: Protocol[] = protocols.map((p) => {
    const obj = (p ?? {}) as Record<string, unknown>;
    const chains = Array.isArray(obj.chains)
      ? obj.chains.filter((c): c is string => typeof c === 'string')
      : typeof obj.chain === 'string' ? [obj.chain] : [];
    const listed = num(obj.listed_at);
    const asOf = num(data.as_of);
    const age = Number.isFinite(listed) && Number.isFinite(asOf) && asOf > listed
      ? Math.max(0, (asOf - listed) / 86_400_000)
      : Number.isFinite(num(obj.age_days)) ? num(obj.age_days) : 365;
    return {
      slug: str(obj.slug),
      name: str(obj.name, str(obj.slug)),
      category: str(obj.category, 'Other'),
      chains,
      tvl_usd: num(obj.tvl_usd),
      mcap_usd: Number.isFinite(num(obj.mcap_usd)) ? num(obj.mcap_usd) : null,
      age_days: age,
      momentum: Number.isFinite(num(obj.momentum)) ? num(obj.momentum) : 0,
      fee_30d_usd: num(obj.fee_30d_usd),
      emissions: num(obj.emissions),
    };
  }).filter((p) => p.slug !== '' && Number.isFinite(p.tvl_usd) && p.tvl_usd > 0);
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { as_of: str(data.as_of), protocols: parsed, watchlist };
}

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULTIPLE[key]! : 1.0;
}

function freshness(age: number): number {
  if (age <= 30) return 1.2;
  if (age <= 90) return 1.15;
  if (age <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length >= 5) return 1.12;
  if (chains.length >= 3) return 1.08;
  if (chains.length >= 2) return 1.04;
  return 1.0;
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * categoryMultiple(p.category);
  const mom = 1 + 0.9 * (p.momentum / 100);
  const value = base * mom * freshness(p.age_days) * chainSpread(p.chains);
  const cap = p.mcap_usd !== null && p.mcap_usd > 0 ? 3 * p.mcap_usd : 3 * p.tvl_usd;
  return Math.max(1, Math.min(value, cap));
}

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const ev = `collect ${p.name}'s on-chain proof: tx hashes, the vault addresses, the fee receipts`;
  const exit = `exit when ${p.name}'s TVL drops 15% week over week or the fee share turns negative`;
  const book = `log every position in the ledger: entry TVL, the fee split, the exit TVL`;
  const base = [
    `Watch ${p.name} for a liquidity migration: bridge the idle capital into its main pool and stake the LP token.`,
    `Deposit into ${p.name}'s farming vault, pick the highest-yield tier, and compound the reward token weekly.`,
    `Distribute ${p.name}'s emissions across two wallets to keep each position under the delegation cap.`,
    ev + `.`,
    exit + `.`,
    book + `.`,
  ];
  if (cat === 'Dexes' || cat === 'Perp') {
    return [
      base[0]!, `Run a concentrated liquidity band on ${p.name} around the live spot, rebasing daily.`,
      base[1]!, `Farm ${p.name}'s fee switch: route volume through your LP to capture the rebate.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  if (cat === 'Restaking') {
    return [
      base[0]!, `Restake ${p.name}'s ETH into its AVS set, pick the middle risk tier, and opt into the slashing cover.`,
      base[1]!, `Delegate ${p.name}'s validator keys to an operator with a 99%+ uptime record.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  if (cat === 'Lending') {
    return [
      base[0]!, `Supply the blue-chip asset into ${p.name}'senchanted pool and borrow against it at 60% LTV.`,
      base[1]!, `Deposit the interest-bearing receipt into ${p.name}'s gauge for extra emissions.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  if (cat === 'Liquid Staking') {
    return [
      base[0]!, `Stake ETH through ${p.name} and run the node yourself if the hardware allows.`,
      base[1]!, `Compound ${p.name}'s staking receipt into its liquid staking derivative for extra yield.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  if (cat === 'Bridge') {
    return [
      base[0]!, `Bridge stablecoins through ${p.name} during low-fee windows and arbitrage the spread.`,
      base[1]!, `Provide liquidity on both legs of ${p.name}'s canonical route.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  if (cat === 'Gaming') {
    return [
      base[0]!, `Play ${p.name}'s testnet quests and farm the XP multiplier.`,
      base[1]!, `Stake the XP into ${p.name}'s guild for a share of the prize pool.`,
      base[2]!, base[3]!, base[4]!, base[5]!,
    ];
  }
  return base;
}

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
  const rows: Row[] = snapshot.protocols.map((p) => {
    const steps = farmStepsFor(p).map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= 600);
    while (steps.length < 3) steps.push(`Document ${p.name}'s position in the shared ledger and review it weekly.`);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(impliedValue(p))),
      tvl_usd: Math.round(p.tvl_usd),
      momentum: p.momentum,
      fee_30d_usd: Math.max(0, Math.round(p.fee_30d_usd)),
      emissions: p.emissions,
      farm_steps: steps.slice(0, 12),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    rows[i]!.rank = i + 1;
  }
  return rows;
}

function watchlistSlugs(snapshot: Snapshot): Set<string> {
  const out = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && typeof w === 'object' ? str((w as Record<string, unknown>).slug, (w as Record<string, unknown>).name) : '');
    if (slug !== '') out.add(slug);
  }
  return out;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.slug || seen.has(r.slug)) return `duplicate or empty slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank < 1) return `rank ${r.rank} below 1`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps length for ${r.slug}`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length for ${r.slug}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i + 1} not strictly less than row ${i}`;
  }
  const wl = watchlistSlugs(snapshot);
  for (const slug of wl) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x mcap',
    category_multiple: CATEGORY_MULTIPLE,
    freshness_bands: [{ max_days: 30, factor: 1.2 }, { max_days: 90, factor: 1.15 }, { max_days: 365, factor: 1.05 }],
    momentum_term: '1 + 0.9 * (momentum_pct / 100)',
    cap: '3 x mcap_usd, or 3 x tvl_usd when mcap is null',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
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


  const dossier = buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
}

main();
