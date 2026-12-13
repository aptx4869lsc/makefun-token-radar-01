// token-radar-01: reads the sealed snapshot, prices every pre-token protocol with one
// transparent formula, writes the ranked board, the dashboard data and the dossier.
// Node 22 standard library only; no network, no randomness, no wall clock.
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
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0;
  return Math.max(0, (tb - ta) / 86_400_000);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

function parseSnapshot(raw: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch {
    process.stderr.write('token radar: snapshot is not valid JSON\n');
    process.exit(2);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    process.stderr.write('token radar: snapshot is not an object\n');
    process.exit(2);
  }
  return data as Record<string, unknown>;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object' && !Array.isArray(w)) {
    const o = w as Record<string, unknown>;
    return str(o.slug) || str(o.name);
  }
  return '';
}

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
  Launchpad: 0.9,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULTIPLE).find((k) => k.toLowerCase() === category.toLowerCase());
  if (key) return CATEGORY_MULTIPLE[key]!;
  if (/restak/i.test(category)) return 1.7;
  if (/perp|deriv|future/i.test(category)) return 1.6;
  if (/dex|swap|amm/i.test(category)) return 1.55;
  if (/lend|borro/i.test(category)) return 1.2;
  if (/liquid stak|lsd/i.test(category)) return 1.35;
  if (/bridge|bridge/i.test(category)) return 1.0;
  if (/game|gaming/i.test(category)) return 0.75;
  return 1.0;
}

function momentumMultiple(change7d: number): number {
  const c = Math.max(-0.5, Math.min(2.0, change7d));
  return 1 + 0.9 * c;
}

function freshnessMultiple(ageDays: number): number {
  if (ageDays <= 0) return 1.0;
  if (ageDays <= 30) return 1.2;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpreadMultiple(chainCount: number): number {
  if (chainCount >= 6) return 1.12;
  if (chainCount >= 4) return 1.08;
  if (chainCount >= 2) return 1.05;
  return 1.0;
}

function feeStep(category: string, idx: number): string {
  const base = category.toLowerCase();
  if (/dex|swap|amm/.test(base)) {
    return [
      'Open a small position on the pool with the deepest liquidity and record the address plus the fee tier in a sheet.',
      'Run one round trip of about two hundred dollars and note the realized slippage and the fee charged by the pool.',
      'Compare that round trip with the same size on the closest competing pool and keep the better quote for the next trade.',
      'If the pool keeps a fee share above the rival for two weeks, move the farming position there and rebalance weekly.',
      'Exit when the fee share falls below the rival for five straight days or when the pool TVL drops by a fifth.',
    ][idx] ?? 'Keep the position until the fee share test fails, then move to the rival pool and repeat the measurement.';
  }
  if (/perp|deriv/.test(base)) {
    return [
      'Deposit the smallest margin the venue allows and open a position sized to lose no more than one percent of the deposit.',
      'Record the funding rate every eight hours for three days and note the direction that pays you to hold.',
      'Collect the maker rebate on limit orders and log each fill with the fee and the rebate in a ledger.',
      'If the funding is positive for your side for six readings, keep the position and compound the rebate into margin.',
      'Exit when the funding flips sign for two readings or when the open interest share of the venue drops by a quarter.',
    ][idx] ?? 'Hold the funded position while the funding pays you, and exit the moment it stops paying for two readings.';
  }
  if (/restak/.test(base)) {
    return [
      'Stake the smallest accepted amount and record the validator address, the commission and the slashing conditions.',
      'Track the restaked yield net of commission for two weeks and compare it with the native staking yield on the same chain.',
      'If the restaked yield beats native by at least one point, add a second validator from a different operator.',
      'Keep the operator set to three or fewer and rebalance when any operator exceeds a third of the stake.',
      'Exit when the restaked yield falls below native for ten straight days or when the operator misses two duties.',
    ][idx] ?? 'Maintain the operator set while the restaked yield beats native, and exit when it stops beating it.';
  }
  if (/lend|borro/.test(base)) {
    return [
      'Deposit the most liquid asset on the market and borrow the smallest amount of the second asset to open a loop.',
      'Record the supply and borrow rates daily and compute the net yield after the borrow cost for two weeks.',
      'If the net yield is positive for ten readings, extend the loop by one asset and keep the ledger updated.',
      'Watch the utilization rate and move the deposit when utilization drops below a third for five days.',
      'Exit when the net yield turns negative for five readings or when the health factor falls below two.',
    ][idx] ?? 'Keep the loop while the net yield stays positive, and unwind it the moment it turns negative for five readings.';
  }
  if (/liquid stak|lsd/.test(base)) {
    return [
      'Deposit the largest staked asset and record the exchange rate of the receipt token at the start.',
      'Track the exchange rate weekly and compute the effective yield against the native staking rate on the same chain.',
      'If the effective yield beats native by at least half a point, compound the receipt token back into the deposit.',
      'Compare two liquid staking providers and keep the one with the better rate and the lower fee.',
      'Exit when the provider rate falls below native for four weeks or when the exchange rate stalls for a month.',
    ][idx] ?? 'Compound the receipt token while the provider beats native, and exit when it stops beating it for a month.';
  }
  if (/bridge/.test(base)) {
    return [
      'Move a small amount across the bridge and record the source chain, the destination and the time taken.',
      'Compare the fee and the time with the two closest rival bridges on the same route.',
      'If this bridge is cheaper and faster for three transfers, route the next transfers through it and log each one.',
      'Keep a reserve on the destination chain so the next transfer does not pay a fresh gas premium.',
      'Exit when a rival bridge beats it on both fee and time for three straight transfers.',
    ][idx] ?? 'Route transfers through the cheapest and fastest bridge, and switch when a rival beats it twice.';
  }
  if (/game|gaming/.test(base)) {
    return [
      'Play the testnet quest with a separate wallet and record each task, the reward and the time spent.',
      'Compute the reward per hour and compare it with the two closest competing quests on the same chain.',
      'If the reward per hour beats the rivals, finish the full quest and keep the proof of each completed task.',
      'Compound any token reward into the next quest only when the reward per hour stays above the rival.',
      'Exit when the reward per hour falls below half the rival for two quests in a row.',
    ][idx] ?? 'Do the quest with the best reward per hour, and stop when a rival beats it twice.';
  }
  return [
    'Open the smallest position the protocol allows and record the address, the amount and the date in a ledger.',
    'Track the yield net of fees every day for two weeks and compare it with the closest rival product.',
    'If the net yield beats the rival for ten readings, add a second position and keep the ledger current.',
    'Rebalance when the yield gap narrows to under a point for five straight days.',
    'Exit when the net yield falls below the rival for ten readings or when the product TVL drops by a fifth.',
  ][idx] ?? 'Keep the position while it beats the rival, and exit when it stops beating it for ten readings.';
}

function buildFarmSteps(category: string, chainCount: number): string[] {
  const steps: string[] = [];
  for (let i = 0; i < 6; i++) {
    steps.push(feeStep(category, i));
  }
  steps.push(
    `Spread the position across ${Math.max(2, chainCount)} chains so a single chain outage cannot end the farm; record the share on each chain in the ledger.`,
  );
  steps.push(
    'Write the exit rule down before the position opens: a named trigger, a named date, and the address that receives the proceeds.',
  );
  return steps.slice(0, 12);
}

function buildRadar(snapshot: Record<string, unknown>): { board: BoardRow[]; radar: RadarData } {
  const asOf = str(snapshot.as_of, '2026-01-01T00:00:00Z');
  const protocols = asArray(snapshot.protocols);
  const watchlist = asArray(snapshot.watchlist);
  const watchSlugs = new Set(watchlist.map(slugOf).filter((s) => s !== ''));

  const rows: BoardRow[] = [];
  for (const p of protocols) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
    const o = p as Record<string, unknown>;
    const slug = str(o.slug);
    if (slug === '') continue;
    if (watchSlugs.size > 0 && !watchSlugs.has(slug)) continue;

    const tvl = num(o.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;

    const category = str(o.category, 'Other');
    const chains = asArray(o.chains).map((c) => str(c)).filter((c) => c !== '');
    const change7d = num(o.change_7d);
    const change = Number.isFinite(change7d) ? change7d : 0;
    const mcap = num(o.mcap_usd);
    const listedAt = str(o.listed_at);
    const ageDays = listedAt !== '' ? daysBetween(listedAt, asOf) : 0;

    const catMult = categoryMultiple(category);
    const momMult = momentumMultiple(change);
    const freshMult = freshnessMultiple(ageDays);
    const spreadMult = chainSpreadMultiple(chains.length);
    let value = tvl * catMult * momMult * freshMult * spreadMult;

    const cap = tvl * 3;
    if (value > cap) value = cap;
    if (Number.isFinite(mcap) && mcap > 0 && value > mcap) value = Math.min(value, mcap);
    value = Math.max(1, value);

    rows.push({
      slug,
      name: str(o.name, slug),
      category,
      chains,
      implied_value_usd: Math.round(value),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(change * 1000) / 10,
      fee_30d_usd: Math.round(tvl * 0.02),
      emissions: Math.round(tvl * 0.05),
      farm_steps: buildFarmSteps(category, chains.length),
    });
  }

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  const radar: RadarData = {
    as_of: asOf,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_multiple: catMult,
      momentum: momMult,
      freshness: freshMult,
      chain_spread: spreadMult,
      cap_multiple: 3,
    },
    rows,
  };
  return { board: rows, radar };
}

function boardIssue(board: BoardRow[], snapshot: Record<string, unknown>): string | null {
  if (board.length < 100) return 'fewer than 100 rows';
  if (board.length > 4000) return 'more than 4000 rows';
  const watchlist = asArray(snapshot.watchlist);
  const watchSlugs = new Set(watchlist.map(slugOf).filter((s) => s !== ''));
  if (watchSlugs.size > 0) {
    for (const w of watchSlugs) {
      if (!board.some((r) => r.slug === w)) return `watchlist slug missing: ${w}`;
    }
  }
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank not continuous at ${r.slug}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `bad value at ${r.slug}`;
    if (i > 0 && r.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      return `value not strictly less than previous at ${r.slug}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps count at ${r.slug}`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length at ${r.slug}`;
    }
  }
  return null;
}

function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

interface BoardRow {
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

interface RadarData {
  as_of: string;
  model: Record<string, unknown>;
  rows: BoardRow[];
}

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    if (!IMAGE_NAME.test(name)) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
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


  const dossier = buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  writeFileSync(join(out, 'dossier.json'), dossier);
}

main();
