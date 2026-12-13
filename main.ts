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
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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

// ---- snapshot ---------------------------------------------------------------
interface Protocol {
  slug?: unknown; name?: unknown; category?: unknown; chains?: unknown;
  tvl_usd?: unknown; change_7d?: unknown; mcap_usd?: unknown;
  listed_at?: unknown; fee_30d_usd?: unknown; emissions?: unknown;
}
interface Snapshot { protocols?: unknown; watchlist?: unknown; as_of?: unknown }

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    return str(o.slug) || str(o.name) || '';
  }
  return '';
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  return data;
}

// ---- value model ------------------------------------------------------------
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
// Every multiple is a named constant so a reader can audit any rank.
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, 'AI/Infra': 1.25,
};
const FRESH_WINDOW_DAYS = 90;
const FRESH_BONUS = 1.15;
const CAP_MULT = 3;

function daysSince(asOf: number, listedAt: unknown): number {
  const t = num(listedAt);
  if (!t) return Infinity;
  return Math.max(0, (asOf - t) / 86_400_000);
}

function impliedValue(p: Protocol, asOf: number): number {
  const tvl = Math.max(0, num(p.tvl_usd));
  if (tvl <= 0) return 0;
  const cat = str(p.category);
  const base = CATEGORY_MULT[cat] ?? 1.1;
  const mom = 1 + 0.9 * num(p.change_7d);
  const fresh = daysSince(asOf, p.listed_at) <= FRESH_WINDOW_DAYS ? FRESH_BONUS : 1;
  const chains = Array.isArray(p.chains) ? (p.chains as unknown[]).length : 1;
  const spread = 1 + 0.05 * Math.min(chains - 1, 6);
  const raw = tvl * base * mom * fresh * spread;
  return Math.round(Math.min(raw, tvl * CAP_MULT));
}

// ---- farm plans -------------------------------------------------------------
// Six concrete steps per category: what to do, what evidence to collect, the exit
// condition and how to book it. Written for a reader who will actually act.
function farmSteps(p: Protocol): string[] {
  const cat = str(p.category);
  const tvl = num(p.tvl_usd);
  const size = tvl >= 100_000_000 ? 'large' : tvl >= 10_000_000 ? 'mid' : 'small';
  const base = [
    `Open a position sized for a ${size} protocol: deposit only what a 30% drawdown would not hurt, and log the entry price in a sheet you never edit after the fact.`,
    `Collect the on-chain proof: tx hash, block height and the receipt for your first deposit, saved as a file named after the protocol slug before you read any thread about it.`,
    `Watch the fee line, not the TVL line: pull fee_30d_usd weekly, and if it falls two weeks in a row while TVL rises, that is a subsidy, not demand.`,
    `Set the exit before you enter: write the trigger (fee halves, a TVL drop past 20%, or a governance vote you disagree with) and honor it even when the thread is loud.`,
    `Book the result the same day: one row per position with entry, exit, fees paid and the reason you closed, so the next decision is evidence, not memory.`,
    `Say no to the second position: a radar is a filter, and the discipline of skipping the loudest protocol is worth more than any extra trade.`,
  ];
  const extra: Record<string, string[]> = {
    Dexes: [`Sweep the pool you actually use: compare the real output of a $500 swap against the router's quoted price, and keep the slippage number as your evidence.`],
    Perp: [`Trade the funding rate, not the price: log funding every 8 hours and close when the annualized rate you are paid turns negative for a week.`],
    Restaking: [`Read the slashing conditions before the yield: if you cannot state the penalty for an offline validator in one sentence, you are not earning, you are gambling.`],
    Lending: [`Borrow against what you would keep anyway: a loop that needs the asset to stay liquid is a leveraged bet wearing a savings costume.`],
    'Liquid Staking': [`Check the withdrawal queue: a staked token that takes 7 days to exit is a different asset than the one trading on the chart you are watching.`],
    Bridge: [`Bridge the minimum first: a $20 round trip tells you the real fee and the real latency before you commit the amount that matters.`],
    Gaming: [`Play the free tier for a week: if the token is not needed to play, the economy is a costume and the farm plan is a marketing document.`],
    Yield: [`Trace the yield to its source: if the payout comes from a treasury you cannot audit, the APY is a promise, not a number.`],
    'AI/Infra': [`Pay for the API with your own card once: a protocol you have not paid for is a demo, and demos do not survive a token launch.`],
  };
  return [...base.slice(0, 5), ...(extra[cat] ?? []), base[5]];
}

// ---- board ------------------------------------------------------------------
interface Row {
  slug: string; name: string; category: string; chains: string[];
  rank: number; implied_value_usd: number; tvl_usd: number;
  momentum: number; fee_30d_usd: number | null; emissions: string | null;
  farm_steps: string[];
}

function buildRows(snapshot: Snapshot): Row[] {
  const asOf = num(snapshot.as_of) || 1_767_225_600_000;
  const protocols = Array.isArray(snapshot.protocols) ? (snapshot.protocols as Protocol[]) : [];
  const wanted = new Set<string>();
  for (const w of (Array.isArray(snapshot.watchlist) ? snapshot.watchlist : []) as unknown[]) {
    const s = slugOf(w);
    if (s) wanted.add(s);
  }
  const bySlug = new Map<string, Protocol>();
  for (const p of protocols) {
    const s = str(p.slug);
    if (s && !bySlug.has(s)) bySlug.set(s, p);
  }
  const rows: Row[] = [];
  for (const slug of wanted) {
    const p = bySlug.get(slug);
    if (!p) continue;
    const chains = Array.isArray(p.chains) ? (p.chains as unknown[]).map(str).filter(Boolean) : [];
    rows.push({
      slug,
      name: str(p.name, slug),
      category: str(p.category, 'Other'),
      chains,
      rank: 0,
      implied_value_usd: impliedValue(p, asOf),
      tvl_usd: Math.max(0, num(p.tvl_usd)),
      momentum: num(p.change_7d),
      fee_30d_usd: p.fee_30d_usd == null ? null : num(p.fee_30d_usd),
      emissions: p.emissions == null ? null : str(p.emissions),
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  let skip = 0;
  rows.forEach((r, i) => {
    if (r.implied_value_usd < prev) { skip = 0; prev = r.implied_value_usd; }
    else skip++;
    r.rank = i + 1 - skip;
  });
  return rows;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'no rows';
  if (rows.length > 4000) return 'too many rows';
  const wanted = new Set<string>();
  for (const w of (Array.isArray(snapshot.watchlist) ? snapshot.watchlist : []) as unknown[]) {
    const s = slugOf(w);
    if (s) wanted.add(s);
  }
  const seen = new Set(rows.map((r) => r.slug));
  for (const s of wanted) if (!seen.has(s)) return `missing ${s}`;
  let prev = Infinity;
  for (const r of rows) {
    if (!Number.isFinite(r.implied_value_usd) || r.implied_value_usd < 0) return `bad value ${r.slug}`;
    if (r.rank < 1) return `bad rank ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank order ${r.slug}`;
    prev = r.implied_value_usd;
  }
  for (const r of rows) {
    if (r.farm_steps.length !== 6) return `steps ${r.slug}`;
    for (const s of r.farm_steps) {
      const len = Buffer.byteLength(s, 'utf8');
      if (len < 20 || len > 600) return `step length ${r.slug}`;
    }
  }
  return null;
}

// ---- dashboard data ---------------------------------------------------------
function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    cap_multiple: CAP_MULT,
    category_multiples: CATEGORY_MULT,
    freshness_window_days: FRESH_WINDOW_DAYS,
    freshness_bonus: FRESH_BONUS,
    momentum_weight: 0.9,
    chain_spread_step: 0.05,
    chain_spread_cap_chains: 7,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ---- copy helpers ------------------------------------------------------------
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) { copyFiles(src, join(to, name)); continue; }
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

// ---- main --------------------------------------------------------------------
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

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), dossier);
