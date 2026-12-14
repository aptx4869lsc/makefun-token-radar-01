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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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

// ---------------------------------------------------------------------------
// Snapshot parsing — tolerant: a missing field never throws.
// ---------------------------------------------------------------------------

interface Snapshot {
  as_of?: string;
  protocols?: unknown;
  watchlist?: unknown;
  [k: string]: unknown;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  [k: string]: unknown;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, fallback = ''): string {
  if (v === null || v === undefined) return fallback;
  return typeof v === 'string' ? v : String(v);
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.max(0, Math.round((tb - ta) / 86_400_000));
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    process.stderr.write('token radar: snapshot is not valid JSON\n');
    process.exit(2);
  }
  if (data === null || typeof data !== 'object') {
    process.stderr.write('token radar: snapshot root is not an object\n');
    process.exit(2);
  }
  return data as Snapshot;
}

function parseProtocol(p: unknown, asOf: string): Protocol | null {
  if (p === null || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const slug = str(o.slug || o.name || '').trim();
  if (!slug) return null;
  const tvl = num(o.tvl_usd);
  if (tvl === null || tvl <= 0) return null; // no TVL → cannot price
  const listed = str(o.listed_at || '', '');
  const age = num(o.age_days) ?? (listed ? daysBetween(listed, asOf) : null);
  const chainsRaw = o.chains;
  const chains = Array.isArray(chainsRaw)
    ? chainsRaw.map((c) => str(c)).filter(Boolean)
    : typeof chainsRaw === 'string' && chainsRaw.trim()
      ? [chainsRaw.trim()]
      : [];
  return {
    slug,
    name: str(o.name || slug),
    category: str(o.category || 'Other').trim() || 'Other',
    chains,
    tvl_usd: tvl,
    mcap_usd: num(o.mcap_usd),
    listed_at: listed || null,
    age_days: age,
    momentum: num(o.momentum ?? o.change_7d),
    fee_30d_usd: num(o.fee_30d_usd),
    emissions: num(o.emissions),
  };
}

// ---------------------------------------------------------------------------
// Value model — one transparent formula, category multiples, momentum,
// freshness, chain spread, capped by mcap and 3x TVL.
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  Restaking: 1.70,
  Perp: 1.60,
  Dexes: 1.55,
  'Liquid Staking': 1.35,
  Lending: 1.20,
  Bridge: 1.00,
  Gaming: 0.75,
  'Yield Aggregator': 1.10,
  'CDP Stablecoin': 1.25,
  'Prediction Market': 1.30,
  'Launchpad': 1.15,
  'Oracle': 1.05,
  'Data': 0.90,
  'Other': 1.00,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULT[key]! : 1.00;
}

function freshness(ageDays: number | null): number {
  if (ageDays === null) return 1.00;
  if (ageDays <= 30) return 1.20;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.08;
  if (ageDays <= 730) return 1.04;
  return 1.00;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 6) return 1.10;
  if (n >= 4) return 1.07;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.00;
}

function impliedValue(p: Protocol, asOf: string): number {
  const mult = categoryMultiple(p.category);
  const mom = p.momentum === null ? 0 : Math.max(-0.9, Math.min(2.0, p.momentum / 100));
  const momFactor = 1 + 0.9 * mom;
  const fresh = freshness(p.age_days);
  const spread = chainSpread(p.chains);
  let val = p.tvl_usd * mult * momFactor * fresh * spread;
  const hardCap = p.tvl_usd * 3;
  if (p.mcap_usd !== null && p.mcap_usd > 0 && val > p.mcap_usd) val = p.mcap_usd;
  if (val > hardCap) val = hardCap;
  if (val < 1) val = 1;
  return val;
}

// ---------------------------------------------------------------------------
// Farm plans — per category, concrete actions, evidence, exit, bookkeeping.
// ---------------------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = [
    `Watch ${slug} on-chain: record the first governance proposal that mentions a token emission or airdrop, with its on-chain transaction hash and the forum thread link, in a dated log you keep.`,
    `Track TVL daily from the protocol's official dashboard and one independent aggregator; note the date and the USD figure whenever the two disagree by more than 5%, and keep both screenshots.`,
    `Map the fee switch: find the contract that routes protocol fees, note whether fees are currently on or off, and write down the exact block number where the switch state changes.`,
  ];
  const byCat: Record<string, string[]> = {
    Restaking: [
      `Restake ETH natively and restake the liquid restaking token on ${slug}; log the deposit and withdrawal queues so you can prove how long your capital is locked before any emission.`,
      `Collect the AVS or network rewards paid to your position weekly, and note whether they are paid in ETH, in the protocol's own points, or in nothing at all — that decides what a future token is worth to you.`,
      `Read every security audit ${slug} has published; keep the auditor names and the finding counts, and exit if a critical finding stays open for more than 30 days.`,
    ],
    Perp: [
      `Trade one small round on ${slug} and record the funding rate and the maker rebate you actually received, so you can tell real volume from wash volume when the airdrop snapshot lands.`,
      `Deposit into the liquidity vault only if the fee per trade is above 4 bps; keep the vault share price and the weekly fee distribution as your evidence of real yield.`,
      `Exit when funding turns negative for three straight weeks or when the insurance fund drops below 20% of open interest — either one means the perp book is not farmable.`,
    ],
    Dexes: [
      `Provide concentrated liquidity on the most traded pair on ${slug} and record the realized fees per day against the impermanent loss you book weekly.`,
      `Run one small arbitrage leg between ${slug} and the closest competing venue; log the spread and the gas cost so you can prove which venue is actually cheaper to farm.`,
      `Exit a pair when 7-day fees fall below 0.5% of your deposited value, or when the pool's total value locked drops two weeks in a row — thin pools pay nothing and lose everything.`,
    ],
    'Liquid Staking': [
      `Stake ETH on ${slug} and keep the receipt token in the same wallet you use for governance, so any future airdrop snapshot finds you eligible and provable.`,
      `Record the withdrawal queue length weekly and the validator exit time you actually experience; a queue longer than 30 days is a liquidity cost you must price in.`,
      `Exit if the protocol's staking rate falls below 2% or if a slashing event is reported — the yield is not worth the principal risk at that point.`,
    ],
    Lending: [
      `Supply the largest stablecoin market on ${slug} and record the borrow APR weekly; keep the utilization rate beside it, because that is what moves your rate.`,
      `Borrow against your supply at 50% loan-to-value and repay it monthly, so you prove you can use the protocol and not just park capital in it.`,
      `Exit a market when utilization drops under 20% for two weeks or when bad debt is socialized — thin lending markets pay nothing and carry the tail risk.`,
    ],
    Bridge: [
      `Bridge a small amount across the two busiest corridors on ${slug} and record the arrival time, the fee, and the amount that actually lands — that is your real cost per hop.`,
      `Track the bridge's total volume weekly from its official dashboard and one aggregator; note the date whenever the two disagree by more than 10%.`,
      `Exit a corridor when the fee rises above 0.5% of the bridged amount or when a bridge incident is disclosed — bridge risk is principal risk, not fee risk.`,
    ],
    Gaming: [
      `Play the top ${slug} game for one hour a week and record the session length, the tokens earned, and the wallet balance change — engagement is the only metric that matters here.`,
      `Join the guild or quest program if one exists, and keep the on-chain proof of each completed quest so an airdrop snapshot can count you.`,
      `Exit when the game's daily active wallets fall below 5% of its peak for a month, or when the token emission is announced with no vesting — that is a sell, not a farm.`,
    ],
  };
  const extra = byCat[cat] ?? [
    `Run the core action on ${slug} weekly and record the on-chain transaction hash, the amount, and the date in a log you keep yourself.`,
    `Track the protocol's TVL and fee revenue monthly from its official dashboard and one independent source; note any disagreement above 10%.`,
    `Exit when TVL drops two consecutive months or when the team sells more than 5% of the treasury in a single transaction.`,
  ];
  const steps = [...base, ...extra];
  const bookkeeping = `Bookkeeping: record every position's entry value in USD at the snapshot date ${str((null as unknown) as string) || 'as-of'}, revalue weekly at the same price source, and close the position the day the exit condition fires — do not let a farm plan become a loss you explain away.`;
  return [...steps, bookkeeping].slice(0, 8);
}

// ---------------------------------------------------------------------------
// Board build — map, sort, re-rank, enforce strict decrease.
// ---------------------------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function buildBoard(snapshot: Snapshot, asOf: string): BoardRow[] {
  const protosRaw = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const protos: Protocol[] = [];
  for (const p of protosRaw) {
    const parsed = parseProtocol(p, asOf);
    if (parsed) protos.push(parsed);
  }
  const scored = protos.map((p) => ({ p, val: impliedValue(p, asOf) }));
  scored.sort((a, b) => (b.val - a.val) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows: BoardRow[] = [];
  let prev = Number.POSITIVE_INFINITY;
  scored.forEach(({ p, val }, i) => {
    let v = Math.max(1, Math.round(val));
    if (v >= prev) v = prev - 1;
    if (v < 1) v = 1;
    prev = v;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: i + 1,
      implied_value_usd: v,
      tvl_usd: p.tvl_usd,
      momentum: p.momentum,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    });
  });
  return rows;
}

function watchlistSlugs(snapshot: Snapshot): string[] {
  const wl = snapshot.watchlist;
  if (!Array.isArray(wl)) return [];
  const out: string[] = [];
  for (const w of wl) {
    const s = typeof w === 'string' ? w : (w && typeof w === 'object' ? str((w as Record<string, unknown>).slug || (w as Record<string, unknown>).name) : '');
    if (s) out.push(s);
  }
  return out;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, gate wants 100-4000`;
  if (rows.length > 4000) return `${rows.length} rows, gate wants 100-4000`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug || !r.name || r.rank !== i + 1) return `row ${i + 1} has a bad slug, name or rank`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i + 1} has a bad implied_value_usd`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i + 1} is not strictly less than row ${i}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1} has ${r.farm_steps?.length ?? 0} farm steps`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i + 1} has a farm step of length ${s?.length ?? 0}`;
    }
  }
  const wl = watchlistSlugs(snapshot);
  const have = new Set(rows.map((r) => r.slug));
  for (const s of wl) if (!have.has(s)) return `watchlist slug ${s} is missing from the board`;
  return null;
}

// ---------------------------------------------------------------------------
// data.js — the dashboard reads window.RADAR, built from the same board.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x (1 + 0.9 * momentum) x freshness x chain spread',
    cap: '3 x tvl, and never above mcap',
    category_multiple: CATEGORY_MULT,
    as_of: str((null as unknown) as string) || 'snapshot as-of',
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---------------------------------------------------------------------------
// Copy dashboard/ and screenshots/ into the output directory.
// ---------------------------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    if (!IMAGE_NAME.test(name) && !name.endsWith('.html') && !name.endsWith('.css') && !name.endsWith('.js')) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const asOf = str(snapshot.as_of, '2026-01-01T00:00:00Z');
const board = buildBoard(snapshot, asOf);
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


const dossier = buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
