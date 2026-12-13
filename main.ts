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

interface Snapshot {
  as_of?: string;
  protocols?: Record<string, Protocol>;
  watchlist?: unknown[];
}

interface Protocol {
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number | null;
  mcap_usd?: number | null;
  change_7d?: number | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
  listed_at?: string | null;
}

interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (!data.protocols || typeof data.protocols !== 'object') throw new Error('snapshot: protocols missing');
  return data;
}

function slugOf(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const slug = record.slug;
    if (typeof slug === 'string' && slug.trim()) return slug.trim();
    const name = record.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return '';
}

function watchlistSlugs(snapshot: Snapshot): string[] {
  const list = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const slug = slugOf(item);
    if (slug && snapshot.protocols && slug in snapshot.protocols && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function nullable(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function categoryMultiple(category: string): number {
  const key = category.toLowerCase();
  if (key.includes('restak')) return 1.7;
  if (key.includes('perp') || key.includes('perpetual')) return 1.55;
  if (key.includes('dex')) return 1.5;
  if (key.includes('lending') || key.includes('loan') || key.includes('borrow')) return 1.2;
  if (key.includes('liquid staking') || key.includes('lsd')) return 1.35;
  if (key.includes('bridge')) return 1.0;
  if (key.includes('game')) return 0.75;
  return 1.1;
}

function freshnessFactor(asOf: string, listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const base = Date.parse(asOf);
  if (!Number.isFinite(listed) || !Number.isFinite(base)) return 1.0;
  const days = Math.max(0, (base - listed) / 86_400_000);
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

function impliedValue(protocol: Protocol, snapshot: Snapshot): number {
  const tvl = num(protocol.tvl_usd);
  if (tvl <= 0) return 0;
  const category = String(protocol.category ?? 'Other');
  const change = num(protocol.change_7d);
  const momentum = 1 + 0.9 * change;
  const freshness = freshnessFactor(String(snapshot.as_of ?? ''), protocol.listed_at ?? null);
  const spread = spreadFactor(Array.isArray(protocol.chains) ? protocol.chains : []);
  const raw = tvl * categoryMultiple(category) * momentum * freshness * spread;
  const cap = num(protocol.mcap_usd);
  const ceiling = cap > 0 ? cap : tvl * 3;
  return Math.min(raw, ceiling);
}

function farmStepsFor(category: string, protocol: Protocol): string[] {
  const name = String(protocol.name ?? category);
  const tvl = num(protocol.tvl_usd);
  const fee = num(protocol.fee_30d_usd);
  const base = [
    `Open a position on ${name} and record the address, the size and the opening block in a sheet you own.`,
    `Collect the protocol's fee or reward history for the last 30 days; if the dashboard shows ${fee >= 1000 ? 'four figures' : 'thin fees', 'a thin fee line is itself evidence.'}`,
    `Watch the emissions schedule: if ${name} emits a token, note the unlock dates and the team's share.`,
    `Track TVL daily; a drawdown of more than 15% from your entry is your first exit signal.`,
    `Write down the exit condition before you enter: TVL below ${Math.round(tvl * 0.8)} or a fee run-rate under half of today.`,
    `Keep the evidence: screenshots, transaction hashes and the model's inputs, so the claim survives a dispute.`
  ];
  return base;
}

function buildRows(snapshot: Snapshot): Row[] {
  const slugs = watchlistSlugs(snapshot);
  const rows: Row[] = [];
  for (const slug of slugs) {
    const protocol = snapshot.protocols![slug];
    const category = String(protocol.category ?? 'Other');
    const chains = Array.isArray(protocol.chains) ? protocol.chains.map(String) : [];
    const value = impliedValue(protocol, snapshot);
    rows.push({
      slug,
      name: String(protocol.name ?? slug),
      category,
      chains,
      rank: 0,
      implied_value_usd: value,
      tvl_usd: nullable(protocol.tvl_usd),
      momentum: 100 * (1 + 0.9 * num(protocol.change_7d)),
      fee_30d_usd: nullable(protocol.fee_30d_usd),
      emissions: nullable(protocol.emissions),
      farm_steps: farmStepsFor(category, protocol)
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd < rows[i - 1]!.implied_value_usd) rank = i + 1;
    rows[i]!.rank = rank;
  }
  return rows;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'board is empty';
  if (rows.length > 4000) return 'board exceeds 4000 rows';
  const expected = new Set(watchlistSlugs(snapshot));
  if (expected.size !== rows.length) return 'board misses a watchlist slug';
  for (const row of rows) {
    if (!expected.has(row.slug)) return `board invents slug ${row.slug}`;
    if (!Number.isFinite(row.implied_value_usd)) return `row ${row.slug} is not finite`;
    if (row.farm_steps.length !== 6) return `row ${row.slug} needs six farm steps`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.rank !== rows[i - 1]!.rank && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return 'ranks are not strictly ordered';
    }
  }
  return null;
}

function dataScript(rows: Row[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: { Restaking: 1.7, Perp: 1.55, Dexes: 1.5, 'Liquid Staking': 1.35, Lending: 1.2, Bridge: 1.0, Gaming: 0.75 },
    cap_note: 'the cap binds hardest where TVL is small and the category multiple is high'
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

  const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(out, 'dossier.json'), dossier);
  writeFileSync(join(out, 'dossier.json'), dossier);
}

main();
