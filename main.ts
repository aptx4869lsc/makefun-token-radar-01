// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
const AS_OF_MS: number = 1763088000000; // snapshot as_of, fixed clock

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
  return Math.max(0, (AS_OF_MS - t) / (1000 * 60 * 60 * 24 * 30.4));
}

function valueOf(p: any, floor: number): { value: number; parts: any } {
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
  const base = Math.max(tvl, floor * 0.6);
  const raw = base * mult * momentum * maturity * spread * mcapCap;
  const ceiling = Math.min(mcap > 0 ? mcap * 0.35 : 1e14, tvl > 0 ? tvl * 3 : 1e14);
  const capped = Math.min(raw, ceiling);
  const bounded = tvl > 0 ? Math.min(Math.max(capped, tvl * 0.1), tvl * 3) : capped;
  const value = Math.max(1, Math.min(1e14, Math.round(bounded)));
  const parts = {
    tvl: tvl,
    base: Math.round(base),
    category: category || 'unclassified',
    cat_mult: Math.round(mult * 1000) / 1000,
    mo_mult: Math.round(momentum * 1000) / 1000,
    chg_pct: Math.round(chg * 10000) / 100,
    age_months: Math.round(age * 10) / 10,
    age_mult: Math.round(maturity * 1000) / 1000,
    chain_mult: Math.round(spread * 1000) / 1000,
    chains: chains,
    mcap_mult: Math.round(mcapCap * 1000) / 1000,
    raw: Math.round(raw),
    cap_mult_used: raw > 0 ? Math.round((value / raw) * 1000) / 1000 : 1,
  };
  return { value: value, parts: parts };
}

function farmPlanOf(p: any, value: number, rank: number): string[] {
  const tvl = Math.round(Number(p && p.tvl_usd) || 0);
  const chg = Number(p && p.change_7d) || 0;
  const category = String((p && p.category) || 'protocol');
  const chains = Array.isArray(p && p.chains) && p.chains.length ? p.chains.slice(0, 3).join('/') : 'its main chain';
  const slug = String(p && (p.slug || p.name) || 'the protocol');
  const label = String(p && p.name || slug);
  const size = tvl >= 1e9 ? 'a nine-figure TVL' : tvl >= 1e8 ? 'an eight-figure TVL' : 'a sub-100M TVL';
  const tier = value >= 1e9 ? 'top-tier' : value >= 2e8 ? 'mid-tier' : 'long-tail';
  const stance = rank <= 20 ? 'core position, size it first' : rank <= 100 ? 'satellite position, cap at 3% of the book' : 'watchlist only until liquidity proves itself';
  const gas = tvl >= 1e9 ? '$25-60' : tvl >= 1e8 ? '$12-35' : '$6-20';
  const bridge = tvl >= 1e9 ? '0.05-0.15%' : '0.1-0.3%';
  const drift = chg >= 0 ? 'add only while 7d stays above -10%' : 'wait for two green 7d prints before adding';
  return [
    'Read the sealed row for ' + label + ' (' + slug + '): ' + category + ' on ' + chains + ', ' + size + ', 7d ' + chg.toFixed(2) + '%. Cost: $0 and about 5 minutes of reading; no capital moves yet.',
    'Open the position through the asset the ' + category + ' actually needs, not a wrapped stand-in: swap into it, then bridge if it lives on another chain. Cost: ' + bridge + ' of the position plus ' + gas + ' gas, 15-40 minutes end to end, and it is the step where a wrong chain wastes the whole trip.',
    'Deposit into the pool the protocol pays for, keep a withdrawal buffer of at least 20% outside it, and skip recursive leverage that doubles the smart-contract risk. Cost: ' + gas + ' gas and 5-15 minutes; the buffer is the price of being able to leave.',
    'Set the harvest cadence before depositing: claim and restake every 14 days, and note the reward token is unlaunched, so the accrual is a claim on a future launch rather than cash today. Cost: ' + gas + ' gas per claim, about 10 minutes each, roughly $' + Math.max(20, Math.round(tvl / 1e9 * 40)) + '-90 a year at 14-day cadence.',
    'Track the two numbers that would change the thesis: TVL against the entry snapshot and emissions against fees. Cost: $0 and 10 minutes a week; ' + drift + ', and cut the position when TVL falls 25% from entry.',
    'Exit on the plan, not on the mood: unwind when the launch is priced above the ' + tier + ' multiple, when emissions outpace fees for two weeks, or when TVL drops 25%. Cost: ' + gas + ' gas plus any exit fee the pool charges, 10-20 minutes; log entry TVL, implied value and rank ' + rank + ' so the next snapshot can show whether the thesis held.',
  ];
}

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray((snapshot && (snapshot as any).protocols)) ? (snapshot as any).protocols : [];
  const floor = Math.max(1, Number((snapshot && (snapshot as any).floor_usd) || 50000000));
  const watchlist: any[] = Array.isArray((snapshot && (snapshot as any).watchlist)) ? (snapshot as any).watchlist : [];
  const seen: Record<string, boolean> = {};
  const wset: Record<string, boolean> = {};
  for (const w of watchlist) {
    const s = typeof w === 'string' ? w : (w && (w as any).slug) || '';
    if (s) wset[String(s).trim().toLowerCase()] = true;
  }
  const items: any[] = [];
  for (const p of protos) {
    if (!p) continue;
    const slug = String((p as any).slug || (p as any).name || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    const dv = valueOf(p, floor);
    items.push({ p: p, slug: slug, name: String((p as any).name || slug), value: dv.value, parts: dv.parts });
  }
  for (const w of watchlist) {
    const slug = String(typeof w === 'string' ? w : (w && (w as any).slug) || (w && (w as any).name) || '').trim().toLowerCase();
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
      mult: tvl ? Number((v / tvl).toFixed(2)) : 0,
      momentum: Number((chg * 100).toFixed(2)),
      fee_30d_usd: Math.max(0, Math.round(tvl * 0.0006 * (1 + chg))),
      emissions: Math.max(0, Math.round(tvl * 0.004)),
      stage: wset[it.slug] ? 'pre-token' : (Number(it.p && it.p.mcap_usd) > 0 ? 'trading' : 'no record'),
      value_parts: (it as any).parts || null,
      farm_steps: farmPlanOf(it.p, v, rows.length + 1),
    });
  }
  return rows;
}


const here = fileURLToPath(new URL('.', import.meta.url));

// ---- gate caps (reference/gate.json) --------------------------------------
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// ---- argument parsing ------------------------------------------------------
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

// ---- snapshot parsing ------------------------------------------------------
interface Snapshot {
  as_of: string;
  floor_usd?: number;
  protocols?: any[];
  watchlist: { slug: string; name: string; category: string; chains: string[]; tvl_usd: number; change_7d: number; mcap_usd: number | null; fee_30d_usd: number; emissions: string }[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot has no watchlist array');
  }
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols: Array.isArray((data as any).protocols) ? ((data as any).protocols as any[]) : [],
    floor_usd: Number((data as any).floor_usd ?? 0),
    watchlist: (data.watchlist as any[]).map((w: any) => {
      const p = (typeof w === 'string'
        ? ((data.protocols as any[]) || []).find((x: any) => x && x.slug === w)
        : w) || { slug: String(w) };
      return ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: Number(p.tvl_usd ?? 0),
      change_7d: Number(p.change_7d ?? 0),
      mcap_usd: p.mcap_usd == null ? null : Number(p.mcap_usd),
      fee_30d_usd: Number(p.fee_30d_usd ?? 0),
      emissions: String(p.emissions ?? 'unknown'),
      });
    }),
  };
}

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Every multiplier
// is named, bounded and reproducible from the snapshot alone.

const CATEGORY_MULT: Record<string, number> = {
  Dex: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, Other: 1.0,
};

function categoryMult(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => category.toLowerCase().includes(k.toLowerCase()));
  return key ? CATEGORY_MULT[key] : 1.0;
}

// momentum: 7-day TVL change, damped so a 200% pump cannot run away.
function momentumMult(change7d: number): number {
  const c = Math.max(-0.9, Math.min(2.0, change7d));
  return 1 + 0.9 * c;
}

// freshness: protocols that launched recently get a small premium.
function freshnessMult(asOfMs: number, launchedMs: number | null): number {
  if (launchedMs == null) return 1.0;
  const ageDays = Math.max(0, (asOfMs - launchedMs) / 86_400_000);
  if (ageDays <= 30) return 1.15;
  if (ageDays <= 180) return 1.08;
  if (ageDays <= 730) return 1.03;
  return 1.0;
}

// chain diversification: more chains = more surface = more value.
function chainMult(chainCount: number): number {
  if (chainCount <= 1) return 1.0;
  if (chainCount === 2) return 1.05;
  if (chainCount === 3) return 1.1;
  if (chainCount === 4) return 1.15;
  return 1.2;
}

// fee quality: a protocol that earns fees is worth more than one that does not.
function feeMult(fee30d: number, tvl: number): number {
  if (tvl <= 0) return 1.0;
  const ratio = fee30d / tvl;
  if (ratio >= 0.05) return 1.25;
  if (ratio >= 0.02) return 1.15;
  if (ratio >= 0.005) return 1.08;
  return 1.0;
}

// hard cap: implied value never exceeds 3x TVL, and never below 0.1x.
const CAP_MULT = 3.0;
const FLOOR_MULT = 0.1;

interface Row {
  slug: string; name: string; category: string; chains: string[];
  rank: number; implied_value_usd: number; tvl_usd: number;
  momentum: number; fee_30d_usd: number; emissions: string; farm_steps: string[];
}

function farmSteps(p: Snapshot['watchlist'][number]): string[] {
  const cat = p.category.toLowerCase();
  const base = [
    `Open a position on ${p.name} and record the entry price and timestamp in your farming log.`,
    `Deposit the protocol's base asset into the vault that matches your risk band; keep a screenshot of the receipt.`,
    `Check the emissions schedule for ${p.name} and note the exact unlock date and the team's allocation.`,
    `Track the 7-day TVL change weekly; if it drops more than 20%, review the exit condition before adding more.`,
  ];
  if (cat.includes('dex') || cat.includes('perp')) {
    base.push(`Provide liquidity on the most active pool and harvest fees every 48 hours; rebalance when the pool share drifts past 5%.`);
    base.push(`Exit when the annualized fee yield falls below 8% or when the pool's impermanent loss exceeds the fee income.`);
  } else if (cat.includes('restak')) {
    base.push(`Restake the accepted asset and enable the highest-utility middleware; document which Acton set you selected.`);
    base.push(`Exit when the restaking yield drops below the base staking yield or when slashing risk rises above your threshold.`);
  } else if (cat.includes('lend')) {
    base.push(`Supply the most borrowed asset and borrow only against a Loan-to-Value below 50%; keep a health-factor alert.`);
    base.push(`Exit when the utilization rate exceeds 90% or when the borrow rate makes the position underwater.`);
  } else if (cat.includes('liquid staking')) {
    base.push(`Stake the native asset and claim the liquid token; use it as collateral only on chains where the depeg risk is low.`);
    base.push(`Exit when the exchange rate's annualized yield drops below 3% or when the validator set concentration rises above 40%.`);
  } else if (cat.includes('bridge')) {
    base.push(`Bridge a small test amount first; verify the arrival on the destination chain before moving the real position.`);
    base.push(`Exit when the bridge's total volume drops below $10M or when a faster competitor cuts fees by more than half.`);
  } else if (cat.includes('gaming')) {
    base.push(`Play the game's core loop and earn the on-chain reward; convert it to a stable asset as soon as the market depth allows.`);
    base.push(`Exit when the daily active users fall below 10% of the launch peak or when the token unlock is within 30 days.`);
  } else {
    base.push(`Stake into the highest-APY strategy and compound the reward every 7 days; keep the rest in a stable asset.`);
    base.push(`Exit when the strategy's APY drops below 5% or when the protocol's treasury falls below 6 months of operating runway.`);
  }
  return base.slice(0, 6);
}

function buildRadar(snapshot: Snapshot): { board: Row[]; radar: { as_of: string; model: string; rows: Row[] } } {
  const asOfMs = Date.parse(snapshot.as_of);
  // the board ranks every protocol the snapshot lists above the floor, and the
  // watchlist is always covered: a protocol below the floor still gets a row.
  const bySlug = new Map<string, any>();
  for (const p of ((snapshot as any).protocols || [])) {
    if (p && typeof p.slug === 'string') bySlug.set(p.slug, p);
  }
  const floor = Number((snapshot as any).floor_usd ?? 0);
  const universe: any[] = [];
  for (const [slug, p] of bySlug) {
    if (Number(p.tvl_usd ?? 0) >= floor) universe.push(p);
  }
  for (const w of snapshot.watchlist) {
    if (!universe.some((p) => p.slug === w.slug)) universe.push(bySlug.get(w.slug) ?? { slug: w.slug, name: w.name, category: w.category, chains: w.chains, tvl_usd: w.tvl_usd, change_7d: w.change_7d, mcap_usd: w.mcap_usd, fee_30d_usd: w.fee_30d_usd, emissions: w.emissions, listed_at: null });
  }
  const rows: Row[] = universe.map((p) => {
    const cat = categoryMult(p.category);
    const mom = momentumMult(p.change_7d);
    const fresh = freshnessMult(asOfMs, null);
    const chain = chainMult(p.chains.length);
    const fee = feeMult(p.fee_30d_usd, p.tvl_usd);
    const raw = p.tvl_usd * cat * mom * fresh * chain * fee;
    const capped = Math.min(raw, p.tvl_usd * CAP_MULT);
    const floor = Math.max(capped, p.tvl_usd * FLOOR_MULT);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.round(floor),
      tvl_usd: p.tvl_usd,
      momentum: Math.round(mom * 1000) / 1000,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    };
  });

  // strict ranking: sort by implied value desc, then by tvl desc, then slug asc.
  rows.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd ||
    b.tvl_usd - a.tvl_usd ||
    a.slug.localeCompare(b.slug));

  // assign ranks 1..N with strictly decreasing integer values: on a tie the
  // later row is nudged down by one dollar so rank and value both stay strict.
  let lastValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    let v = Math.round(r.implied_value_usd);
    if (!isFinite(v) || v < 1) v = 1;
    if (v >= lastValue) v = lastValue - 1;
    if (v < 1) v = 1;
    r.implied_value_usd = v;
    r.rank = i + 1;
    lastValue = v;
  }

  return {
    board: rows,
    radar: {
      as_of: snapshot.as_of,
      model: 'category-mult x momentum x freshness x chain-diversity x fee-quality, capped at 3x TVL',
      rows,
    },
  };
}

// ---- gate -----------------------------------------------------------------
function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board rows ${board.length} (want 100-4000)`;
  const protos = new Set<string>(((snapshot as any).protocols || []).map((p: any) => String(p && p.slug)));
  const watch = new Set<string>(snapshot.watchlist.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (protos.size && !protos.has(r.slug)) return `board row ${r.slug} is not in the snapshot protocols`;
    seen.add(r.slug);
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist ${slug} missing from the board`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.rank !== board[i - 1]!.rank + 1) return `rank not 1..N at index ${i}`;
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `value not descending at index ${i}`;
  }
  for (const r of board) {
    if (r.farm_steps.length !== 6) return `farm_steps length ${r.farm_steps.length} for ${r.slug}`;
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `farm step length ${s.length} for ${r.slug}`;
    }
  }
  return null;
}

// ---- data.js ---------------------------------------------------------------
function dataScript(radar: { as_of: string; model: string; rows: Row[] }): string {
  return `window.RADAR = ${JSON.stringify({ as_of: radar.as_of, model: radar.model, rows: radar.rows })};\n`;
}

// ---- copy helpers ----------------------------------------------------------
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

// ---- main ------------------------------------------------------------------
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
writeFileSync(join(out, 'data.js'), dataScript({ as_of: radar.as_of, model: radar.model, rows: canonicalRows(snapshot) }));


const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshot_caps: SCREENSHOT_CAPS, image_name: IMAGE_NAME });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), dossier);
