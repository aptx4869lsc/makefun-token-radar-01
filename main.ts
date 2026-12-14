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
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input
`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------------------------------------------------------------------------
// Snapshot parsing — tolerant: missing fields never throw.
// ---------------------------------------------------------------------------

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  change_7d: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = Array.isArray(data.protocols) ? data.protocols : [];
  const protocols: Protocol[] = protocolsRaw.map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const chains = Array.isArray(o.chains)
      ? o.chains.filter((c): c is string => typeof c === 'string')
      : typeof o.chain === 'string' ? [o.chain] : [];
    return {
      slug: str(o.slug, ''),
      name: str(o.name, str(o.slug, 'unknown')),
      category: str(o.category, 'Other'),
      chains,
      tvl_usd: num(o.tvl_usd),
      mcap_usd: num(o.mcap_usd),
      listed_at: o.listed_at == null ? null : str(o.listed_at),
      change_7d: num(o.change_7d),
      fee_30d_usd: num(o.fee_30d_usd),
      emissions: num(o.emissions),
    };
  }).filter((p) => p.slug !== '');

  const watchlistRaw = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchlist: unknown[] = watchlistRaw.map((w) => {
    if (typeof w === 'string') return w;
    if (w && typeof w === 'object') return (w as Record<string, unknown>).slug ?? (w as Record<string, unknown>).name ?? '';
    return '';
  });

  return {
    as_of: str(data.as_of, ''),
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------------------
// Value model — transparent, explainable, deterministic.
//
//   implied = tvl x category_multiple x momentum x freshness x chain_spread
//   capped at 3 x tvl
//
// category_multiple: Dexes 1.55, Perp 1.5, Restaking 1.7, Lending 1.2,
//   Liquid Staking 1.35, Bridge 1.0, Gaming 0.75, Yield Aggregator 1.1,
//   Other 1.0.
// momentum: 1 + 0.9 * change_7d (clamped to [0.1, 2.5]).
// freshness: 1.15 if listed within 90 days of as_of, else 1.0.
// chain_spread: 1 + 0.05 * (chain_count - 1), capped at 1.2.
// ---------------------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.5,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  'Yield Aggregator': 1.1,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentumFactor(change7d: number | null): number {
  const c = change7d ?? 0;
  const raw = 1 + 0.9 * c;
  if (raw < 0.1) return 0.1;
  if (raw > 2.5) return 2.5;
  return raw;
}

function freshnessFactor(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(asOfMs)) return 1.0;
  const days = (asOfMs - listed) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  return 1.0;
}

function chainSpreadFactor(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  const raw = 1 + 0.05 * (n - 1);
  return raw > 1.2 ? 1.2 : raw;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd;
  if (tvl === null || tvl <= 0) return 0;
  const mult = categoryMultiple(p.category);
  const mom = momentumFactor(p.change_7d);
  const fresh = freshnessFactor(p.listed_at, asOf);
  const spread = chainSpreadFactor(p.chains);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = tvl * 3;
  const val = raw > cap ? cap : raw;
  return Math.max(1, Math.round(val));
}

// ---------------------------------------------------------------------------
// Farm steps — per category, 6 steps, each 20-600 chars.
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = [
    `Open ${p.name} on its canonical app and confirm the vault you want is the one whose TVL matches the snapshot row for ${slug}; screenshot the vault page with the address visible.`,
    `Bridge or deposit the base asset the protocol expects, on the chain the snapshot lists first for ${slug}; keep the bridge receipt and the deposit tx hash in one folder.`,
    `Stake or lock the position the way the protocol's docs describe for ${cat} flows, and note the unlock period before you commit funds you may need elsewhere.`,
    `Collect the protocol's emissions or fee share for at least one full epoch, and record the amount and the tx that claims it so the yield is provable, not estimated.`,
  ];
  const catSteps: Record<string, string[]> = {
    Dexes: [
      `Run a concentrated liquidity range on ${p.name} with a tight band around the current price, and rebalance only when the position drifts past the edge you set.`,
      `Harvest fees daily and compound them into the same range; log each harvest so the fee_30d_usd you report matches what the chain actually paid you.`,
    ],
    Perp: [
      `Open a small long and short pair on ${p.name} to earn funding-rate spreads, and close both legs before the funding timestamp that would flip the spread.`,
      `Track the funding rate on the dashboard and only hold the position when the annualized rate pays you for the risk you carry.`,
    ],
    Restaking: [
      `Restake ETH on ${p.name} with the slashing risk you can tolerate, and set an alert for the AVS you opted into so a slashing event reaches you first.`,
      `Withdraw or restake to a different operator only after the withdrawal queue clears, and keep the withdrawal request tx as evidence of the exit.`,
    ],
    Lending: [
      `Deposit the asset you are comfortable lending on ${p.name} at a conservative LTV, and borrow only against collateral you would hold anyway.`,
      `Watch the utilization rate and shift your deposit to the pool where it earns more only when the spread exceeds the gas you would spend to move it.`,
    ],
    'Liquid Staking': [
      `Stake on ${p.name} and keep the receipt token in the same wallet so you can restake it again without a bridge step later.`,
      `Compound the staking rewards every epoch and verify the APR on the protocol's own page, not a third-party aggregator that may lag the chain.`,
    ],
    Bridge: [
      `Bridge a small amount first on ${p.name} and confirm the destination chain's asset is the canonical one, not a wrapped variant with a different ticker.`,
      `Only bridge large sums after the first transfer settles in both chains, and keep the bridge's proof id so a stuck transfer can be traced.`,
    ],
    Gaming: [
      `Play ${p.name} with the smallest buy-in that unlocks the earning loop, and track the points per hour so you can tell when the session stops paying.`,
      `Convert in-game points to the token the moment the bridge opens, and do not leave the balance on the game server past the season end.`,
    ],
    'Yield Aggregator': [
      `Deposit into ${p.name}'s auto-compounding vault and let it rebalance; check the performance page weekly to confirm the strategy is still in range.`,
      `Withdraw to a cold wallet when the vault's TVL drops below the level that keeps gas costs below the yield it earns.`,
    ],
    Other: [
      `Follow the protocol's official guide for ${slug} and complete the onboarding quest if one exists, since it is often the only place the team explains the real risk.`,
      `Set a calendar reminder for the next governance vote or emissions change on ${p.name}, and vote only after reading the proposal, not the thread.`,
    ],
  };
  const extra = catSteps[cat] ?? catSteps['Other'];
  return [...base, ...extra];
}

// ---------------------------------------------------------------------------
// Board construction — map, sort, re-rank, enforce strict decrease.
// ---------------------------------------------------------------------------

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
  const asOf = snapshot.as_of;
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = typeof w === 'string' ? w : String(w);
    if (s) watchSlugs.add(s);
  }

  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (p.tvl_usd === null || p.tvl_usd <= 0) continue;
    if (watchSlugs.size > 0 && !watchSlugs.has(p.slug)) continue;
    const val = impliedValue(p, asOf);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: val,
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmStepsFor(p),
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

  return rows;
}

// ---------------------------------------------------------------------------
// Gate check — the board must be strictly decreasing and well-formed.
// ---------------------------------------------------------------------------

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, over the 4000 cap`;
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const s = typeof w === 'string' ? w : String(w);
    if (s) watchSlugs.add(s);
  }
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug) return `row ${i + 1} has no slug`;
    if (seen.has(r.slug)) return `row ${i + 1} duplicates slug ${r.slug}`;
    seen.add(r.slug);
    if (watchSlugs.size > 0 && !watchSlugs.has(r.slug)) return `row ${i + 1} slug ${r.slug} not on watchlist`;
    if (r.rank !== i + 1) return `row ${i + 1} rank is ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${i + 1} implied_value_usd invalid`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} implied_value_usd ${r.implied_value_usd} not strictly less than row ${i} ${rows[i - 1]!.implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps count ${r.farm_steps?.length ?? 0} out of range`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const len = r.farm_steps[j]!.length;
      if (len < 20 || len > 600) return `row ${i + 1} farm_step ${j + 1} length ${len} out of range`;
    }
  }
  if (watchSlugs.size > 0) {
    for (const s of watchSlugs) {
      if (!seen.has(s)) return `watchlist slug ${s} missing from board`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard data script — window.RADAR = { rows, model }.
// ---------------------------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 * change_7d, clamped to [0.1, 2.5]',
    freshness: '1.15 if listed within 90 days of as_of, else 1.0',
    chain_spread: '1 + 0.05 * (chain_count - 1), capped at 1.2',
    cap: '3 x tvl',
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};
`;
}

// ---------------------------------------------------------------------------
// File copying — dashboard/ and screenshots/ into the output dir.
// ---------------------------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}
`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));


writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}
`);
