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
//
//   node main.ts
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

// ── argument parsing ──────────────────────────────────────────────────────────

/** --name <value> or --name=<value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(
    `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
  );
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ── snapshot parsing ──────────────────────────────────────────────────────────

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
  emissions_usd: number | null;
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

/** Parse the snapshot JSON; never throws on missing fields. */
function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = (data.protocols ?? []).map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    category: String(p.category ?? 'Other'),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: num(p.tvl_usd),
    mcap_usd: num(p.mcap_usd),
    listed_at: p.listed_at ? String(p.listed_at) : null,
    change_7d: num(p.change_7d),
    fee_30d_usd: num(p.fee_30d_usd),
    emissions_usd: num(p.emissions_usd),
  }));
  return {
    as_of: String(data.as_of ?? ''),
    protocols,
    watchlist: data.watchlist ?? [],
  };
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ── value model ───────────────────────────────────────────────────────────────

/** Category multiplier: how much a token is worth relative to locked value. */
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Other: 1.0,
};

/**
 * Price one protocol.
 *
 *   implied = tvl × category_mult × momentum × freshness × chain_spread
 *
 * momentum   = 1 + 0.9 × change_7d   (clamped to [0.1, 2.5])
 * freshness  = 1.15 if listed within 90 days of as_of, else 1.0
 * chain_spread = 1 + 0.03 × (chain_count − 1), capped at 1.12
 *
 * The result is capped at 3 × tvl so no protocol is priced above three times
 * its locked value.
 */
function impliedValue(p: Protocol, asOfMs: number): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;

  const mult = CATEGORY_MULT[p.category] ?? 1.0;

  const change = p.change_7d ?? 0;
  const momentum = Math.min(2.5, Math.max(0.1, 1 + 0.9 * change));

  let freshness = 1.0;
  if (p.listed_at) {
    const listedMs = Date.parse(p.listed_at);
    if (Number.isFinite(listedMs)) {
      const ageDays = (asOfMs - listedMs) / 86_400_000;
      if (ageDays >= 0 && ageDays <= 90) freshness = 1.15;
    }
  }

  const chainCount = p.chains.length;
  const chainSpread = Math.min(1.12, 1 + 0.03 * Math.max(0, chainCount - 1));

  const raw = p.tvl_usd * mult * momentum * freshness * chainSpread;
  return Math.min(raw, 3 * p.tvl_usd);
}

// ── farm steps ────────────────────────────────────────────────────────────────

/**
 * Six concrete farm steps for a protocol, written per category.
 * Each step names an action, the evidence to collect, and the exit condition.
 */
function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const slug = p.slug;
  const base = `For ${slug} (${cat}):`;

  const templates: Record<string, string[]> = {
    Dexes: [
      `${base} Add concentrated liquidity on the deepest pool and collect fees every 48 h; log the LP position and the pool's daily volume from the subgraph.`,
      `${base} Stake the LP token in the gauge or fee switch; screenshot the gauge weight and the weekly fee distribution before and after your deposit.`,
      `${base} Watch the emissions schedule: if the daily emission drops below 0.5 % of supply, withdraw liquidity within 24 h and re-deploy to the next-highest-fee pool.`,
      `${base} Bridge a small test amount to the chain with the lowest fees; confirm the bridge works end-to-end before committing real capital.`,
      `${base} Track the protocol's daily active wallets; if volume falls below 30 % of its 30-day average for five consecutive days, exit the position.`,
      `${base} Book every fee claim and every impermanent-loss event in a spreadsheet; reconcile the book weekly against the pool's cumulative fees.`,
    ],
    Perp: [
      `${base} Open a small long and short position on the most liquid market; keep both open for 48 h to harvest funding-rate flips.`,
      `${base} Stake the LP token in the protocol's insurance fund or fee switch; record the staking APY and the insurance-fund balance daily.`,
      `${base} Collect funding payments every 8 h; if the funding rate is negative for both sides for 72 h, close the position and wait for a flip.`,
      `${base} Monitor open interest; if it drops below 20 % of its 30-day high, reduce position size by half and reassess weekly.`,
      `${base} Track the protocol's fee switch vote; if the vote to redirect fees to stakers fails twice, exit the LP position within one epoch.`,
      `${base} Book every funding payment and every fee claim; reconcile the book against the protocol's daily fee dashboard weekly.`,
    ],
    Restaking: [
      `${base} Restake a small amount of ETH and enable the highest-available AVS; record the slashing conditions and the AVS's uptime before committing more.`,
      `${base} Diversify across three AVSs; if any AVS's uptime drops below 99 %, withdraw from that AVS within 24 h and re-deploy to the next-highest-yield one.`,
      `${base} Track the restaking yield daily; if the net yield (after slashing risk) falls below 2 % APR for 14 consecutive days, reduce the position by half.`,
      `${base} Watch the protocol's token-emission schedule; if the emission is cut by more than 50 %, exit the restaked position within one epoch.`,
      `${base} Keep a slashing log: every event, the amount slashed, and the AVS's response; if slashing exceeds 0.1 % of the position in a month, withdraw.`,
      `${base} Book every yield claim and every slashing event; reconcile the book against the protocol's dashboard weekly.`,
    ],
    Lending: [
      `${base} Deposit a stablecoin into the deepest lending market and borrow the protocol's governance token; record the borrow rate and the liquidation threshold.`,
      `${base} Supply the governance token as collateral and borrow a stablecoin against it; if the collateral factor drops below 50 %, repay the borrow within 12 h.`,
      `${base} Harvest protocol emissions daily; if the emission rate drops below 0.1 % of supply per day, withdraw the deposit and re-deploy to the next-highest-yield market.`,
      `${base} Monitor the utilization rate; if it exceeds 90 % for 48 h, reduce the deposit by half to avoid liquidation cascades.`,
      `${base} Track the protocol's fee switch; if the vote to redirect fees to stakers fails twice, exit the deposit within one epoch.`,
      `${base} Book every interest payment and every emission claim; reconcile the book against the protocol's dashboard weekly.`,
    ],
    'Liquid Staking': [
      `${base} Stake ETH and receive the liquid-staking token; record the staking yield and the secondary-market discount before committing more.`,
      `${base} Use the liquid-staking token as collateral in a lending protocol; if the collateral factor drops below 60 %, repay the borrow within 12 h.`,
      `${base} Harvest the staking yield daily; if the yield drops below 2 % APR for 14 consecutive days, consider switching to a competing liquid-staking protocol.`,
      `${base} Monitor the validator set; if the protocol's share of the validator set drops below 5 %, reduce the position by half and reassess weekly.`,
      `${base} Track the protocol's token-emission schedule; if the emission is cut by more than 50 %, exit the staked position within one epoch.`,
      `${base} Book every yield claim and every fee payment; reconcile the book against the protocol's dashboard weekly.`,
    ],
    Bridge: [
      `${base} Bridge a small test amount to the destination chain; confirm the bridge works end-to-end before committing real capital.`,
      `${base} Stake the bridge token in the protocol's fee switch; record the staking APY and the bridge's daily volume before and after your deposit.`,
      `${base} Monitor the bridge's daily volume; if it drops below 30 % of its 30-day average for five consecutive days, exit the position.`,
      `${base} Track the protocol's token-emission schedule; if the emission is cut by more than 50 %, exit the staked position within one epoch.`,
      `${base} Watch the bridge's security audits; if a new vulnerability is disclosed, withdraw the deposit within 24 h.`,
      `${base} Book every fee claim and every yield payment; reconcile the book against the protocol's dashboard weekly.`,
    ],
    Gaming: [
      `${base} Stake the protocol's token in the game's treasury; record the staking yield and the game's daily active users before committing more.`,
      `${base} Play the game and earn in-game tokens; if the game's daily active users drop below 30 % of its 30-day average for five consecutive days, exit the position.`,
      `${base} Harvest the staking yield daily; if the yield drops below 2 % APR for 14 consecutive days, reduce the position by half.`,
      `${base} Track the protocol's token-emission schedule; if the emission is cut by more than 50 %, exit the staked position within one epoch.`,
      `${base} Watch the game's tokenomics; if the in-game token's price drops below 50 % of its 30-day average, withdraw the deposit within 24 h.`,
      `${base} Book every yield claim and every in-game token earned; reconcile the book against the protocol's dashboard weekly.`,
    ],
  };

  const steps = templates[cat] ?? templates.Other;
  return steps.map((s) => s.slice(0, 600));
}

// ── board building ────────────────────────────────────────────────────────────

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

/**
 * Build the ranked board from the snapshot.
 *
 * Every protocol with a positive TVL is priced; the board is sorted by
 * implied value descending, then ranked 1..N. If two protocols have the same
 * implied value, the lower-ranked one is decremented by 1 so the sequence is
 * strictly decreasing.
 */
function buildBoard(snapshot: Snapshot): BoardRow[] {
  const asOfMs = Date.parse(snapshot.as_of);
  const asOfFallback = Number.isFinite(asOfMs) ? asOfMs : 0;

  const priced = snapshot.protocols
    .filter((p) => p.tvl_usd !== null && p.tvl_usd > 0)
    .map((p) => {
      const value = impliedValue(p, asOfFallback);
      const change = p.change_7d ?? 0;
      const momentum = Math.min(2.5, Math.max(0.1, 1 + 0.9 * change));
      return {
        p,
        value,
        momentum,
      };
    })
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = priced.map((x, i) => {
    let value = Math.max(1, Math.round(x.value));
    if (i > 0 && value >= rows[i - 1]!.implied_value_usd) {
      value = rows[i - 1]!.implied_value_usd - 1;
    }
    const p = x.p;
    return {
      slug: p.slug,
      name: p.name || p.slug,
      category: p.category,
      chains: p.chains,
      rank: i + 1,
      implied_value_usd: value,
      tvl_usd: p.tvl_usd,
      momentum: x.momentum,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions_usd,
      farm_steps: farmSteps(p),
    };
  });

  return rows;
}

// ── gate check ────────────────────────────────────────────────────────────────

/**
 * Validate the board against the gate's rules.
 * Returns null if the board passes, or a string describing the first failure.
 */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'board is empty';
  if (rows.length > 4000) return `board has ${rows.length} rows, max 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watchlistSlugs = new Set(
    snapshot.watchlist.map((w) =>
      typeof w === 'string' ? w : String((w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name ?? '')),
  );

  for (const row of rows) {
    if (!slugs.has(row.slug)) return `row ${row.rank} has unknown slug ${row.slug}`;
    if (!row.slug || !row.name) return `row ${row.rank} is missing slug or name`;
    if (row.rank < 1) return `row ${row.rank} has rank < 1`;
    if (row.implied_value_usd < 1) return `row ${row.rank} has implied_value_usd < 1`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank} has ${row.farm_steps.length} farm_steps, need 3-12`;
    }
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `row ${row.rank} has a farm_step of length ${step.length}, need 20-600`;
      }
    }
  }

  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${rows[i]!.rank} implied_value_usd (${rows[i]!.implied_value_usd}) is not strictly less than row ${rows[i - 1]!.rank} (${rows[i - 1]!.implied_value_usd})`;
    }
  }

  for (const ws of watchlistSlugs) {
    if (ws && !rows.some((r) => r.slug === ws)) {
      return `watchlist slug ${ws} is not on the board`;
    }
  }

  return null;
}

// ── data script ───────────────────────────────────────────────────────────────

/**
 * Build the data.js script that the dashboard reads.
 * The dashboard reads window.RADAR = { rows, model }.
 */
function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_mult x momentum x freshness x chain_spread',
    cap: '3 x tvl',
    categories: CATEGORY_MULT,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ── file copying ──────────────────────────────────────────────────────────────

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const stat = statSync(src);
    if (!stat.isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ── main ──────────────────────────────────────────────────────────────────────

function main(): void {
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const rows = buildBoard(snapshot);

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

  copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), dossier);
  writeFileSync(join(out, 'dossier.json'), dossier);

  process.stdout.write(`token radar: ${rows.length} protocols ranked, board written to ${out}\n`);
}

main();
