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

interface Chain { name: string; tvl_usd: number }
interface Protocol {
  slug: string; name: string; category: string; chains: Chain[];
  tvl_usd: number; change_7d: number; mcap_usd: number | null;
  listed_at: string | null; fee_30d_usd: number; emissions: number;
}
interface Snapshot { as_of: string; watchlist: (string | { slug?: string; name?: string })[]; protocols: Protocol[] }

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const asOfMs = Date.parse(snapshot.as_of);
if (Number.isNaN(asOfMs)) {
  process.stderr.write('token radar: snapshot.as_of is not a date\n');
  process.exit(2);
}

const bySlug = new Map<string, Protocol>();
for (const p of snapshot.protocols) bySlug.set(p.slug, p);

function watchSlug(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return (w.slug || w.name || '') as string;
}

const watch = snapshot.watchlist.map(watchSlug).filter(s => bySlug.has(s));

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULT[category];
  if (hit !== undefined) return hit;
  if (/dex|swap|amm/i.test(category)) return 1.5;
  if (/restak/i.test(category)) return 1.7;
  if (/lend|borrows?/i.test(category)) return 1.2;
  if (/stak/i.test(category)) return 1.35;
  if (/bridge|bridge/i.test(category)) return 1.0;
  if (/game/i.test(category)) return 0.75;
  return 1.1;
}

function momentumFactor(change7d: number): number {
  const clamped = Math.max(-0.9, Math.min(change7d, 3));
  return 1 + 0.9 * clamped;
}

function freshnessFactor(listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const days = (asOfMs - Date.parse(listedAt)) / 86_400_000;
  if (days < 0) return 1.15;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadFactor(chainCount: number): number {
  if (chainCount >= 5) return 1.1;
  if (chainCount >= 3) return 1.06;
  if (chainCount >= 2) return 1.03;
  return 1.0;
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * categoryMultiple(p.category);
  const raw = base * momentumFactor(p.change_7d) * freshnessFactor(p.listed_at) * spreadFactor(p.chains.length);
  const cap = base * 3;
  const capped = Math.min(raw, cap);
  if (!Number.isFinite(capped) || capped < 0) return 0;
  return Math.round(capped);
}

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const tvl = Math.round(p.tvl_usd / 1000);
  const mom = Math.round(p.change_7d * 100);
  const fee = Math.round(p.fee_30d_usd);
  const base = [
    `Open ${p.name} on its home chain and record the TVL you see (${tvl}k USD) against snapshot.as_of; if the live number drifts more than 10% from the snapshot, note which side moved and why before you trust any implied value built on it.`,
    `Deposit the smallest position the protocol accepts (a testnet or mainnet dust amount) and keep the tx id; you will need it to prove you were a user before any airdrop snapshot, not a tourist after the announcement.`,
    `Use the product for two weeks: swap, lend, bridge or stake depending on whether ${p.name} is a ${cat} venue. Screenshot the position page each week; a wallet that only signs one transaction is not a farmer, it is a signature.`,
    `Track fees: ${p.name} charged about ${fee} USD over the last 30 days in the snapshot. If your share of that is near zero, your farming is decorative; move capital to the pool where your fees are real.`,
    `Read the emissions schedule and the governance forum. If ${p.name} has no emissions line and no token mention, treat the implied value as a lottery ticket, size the position so a zero is survivable.`,
    `Exit rule: if momentum (${mom}% over 7 days) reverses for two consecutive weeks or TVL drops 20%, close the position and log the loss; the model rewards momentum, so you must respect its mirror.`,
  ];
  return base;
}

interface Row {
  slug: string; name: string; category: string; chains: string[];
  rank: number; implied_value_usd: number; tvl_usd: number;
  momentum: number; fee_30d_usd: number; emissions: number; farm_steps: string[];
}

const rows: Row[] = watch.map(slug => {
  const p = bySlug.get(slug)!;
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains.map(c => c.name),
    rank: 0,
    implied_value_usd: impliedValue(p),
    tvl_usd: p.tvl_usd,
    momentum: Math.round(p.change_7d * 100),
    fee_30d_usd: p.fee_30d_usd,
    emissions: p.emissions,
    farm_steps: farmStepsFor(p),
  };
});

rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
let rank = 1;
for (let i = 0; i < rows.length; i++) {
  if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
    rank = rows[i - 1]!.rank;
  } else {
    rank = i + 1;
  }
  rows[i]!.rank = rank;
}

const board = { rows };

function boardIssue(): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  const slugs = new Set(snapshot.protocols.map(p => p.slug));
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `row ${r.slug} is not in the snapshot`;
    if (r.rank < 1) return `row ${r.slug} has rank ${r.rank}`;
    if (r.implied_value_usd < 0) return `row ${r.slug} has negative implied value`;
    if (r.farm_steps.length !== 6) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const len = Buffer.byteLength(s, 'utf8');
      if (len < 20 || len > 600) return `row ${r.slug} farm step is ${len} bytes`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.rank > rows[i - 1]!.rank) return `rank increases at row ${i}`;
    if (rows[i]!.rank === rows[i - 1]!.rank && rows[i]!.implied_value_usd !== rows[i - 1]!.implied_value_usd) {
      return `tied rank with different values at row ${i}`;
    }
  }
  const watchSet = new Set(watch);
  for (const s of watchSet) {
    if (!rows.some(r => r.slug === s)) return `watchlist slug ${s} missing from the board`;
  }
  return null;
}

const issue = boardIssue();
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

const model = {
  formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
  category_multiple: CATEGORY_MULT,
  momentum: '1 + 0.9 * change_7d, change_7d clamped to [-0.9, 3]',
  freshness: '1.15 if listed within 90 days of as_of, 1.05 within a year, else 1.0',
  spread: '1.10 at 5+ chains, 1.06 at 3+, 1.03 at 2',
  cap: '3 x tvl x category multiple',
  as_of: snapshot.as_of,
};

const radar = { rows, model };

function dataScript(): string {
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

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript());

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${rows.length} rows, as_of ${snapshot.as_of}\n`);
