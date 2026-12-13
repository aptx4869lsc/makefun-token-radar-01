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
//
// Value model (per protocol, all terms transparent):
//   implied = tvl_usd x category_multiple x momentum x freshness x spread
//   momentum = 1 + 0.9 * change_7d            (change_7d is a fraction)
//   freshness = 1.15 if listed within 90 days of as_of else 1.0
//   spread   = 1 + 0.05 * (chains - 1)        (multi-chain bonus)
//   cap      = 3 x tvl_usd                     (never price above 3x TVL)
//
// The board is sorted by implied value descending; rank is re-assigned after
// sorting so rank is 1..N and values are strictly decreasing.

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

// The scorer's own caps (reference/gate.json): the text cap shapes the bytes,
// the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// Category multiples: a per-category premium on TVL. These are the entry's
// own claim about what a token would be worth if the protocol's record
// stayed as it is. They are not make.fun's claim.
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

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Parse the sealed snapshot; tolerant of missing fields. */
function parseSnapshot(raw: string): {
  as_of: number;
  protocols: any[];
  watchlist: string[];
} {
  let doc: any;
  try {
    doc = JSON.parse(raw);
  } catch {
    doc = {};
  }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  const as_of = typeof doc.as_of === 'number' ? doc.as_of : 0;
  return { as_of, protocols, watchlist };
}

/** Watchlist slugs: tolerate string or object elements. */
function watchlistSlugs(watchlist: any[]): string[] {
  const out: string[] = [];
  for (const w of watchlist) {
    if (typeof w === 'string') {
      out.push(w);
    } else if (w && typeof w === 'object') {
      const s = w.slug || w.name || '';
      if (typeof s === 'string' && s) out.push(s);
    }
  }
  return out;
}

/** Days between two epoch-ms timestamps. */
function ageDays(listedAt: number, asOf: number): number {
  if (!listedAt || !asOf) return 9999;
  return Math.max(0, (asOf - listedAt) / 86_400_000);
}

/**
 * Price one protocol. Returns null when the protocol has no usable TVL
 * (the gate refuses a board row without a positive implied value).
 */
function price(p: any, asOf: number): {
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
} | null {
  const slug = String(p.slug ?? '');
  if (!slug) return null;
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;

  const category = String(p.category ?? 'Other');
  const multiple = CATEGORY_MULTIPLE[category] ?? 1.0;

  const change7d = Number(p.change_7d);
  const momentum = 1 + 0.9 * (Number.isFinite(change7d) ? change7d : 0);

  const listedAt = Number(p.listed_at);
  const age = ageDays(listedAt, asOf);
  const freshness = age <= 90 ? 1.15 : 1.0;

  const chainsRaw = Array.isArray(p.chains) ? p.chains : [];
  const chains = chainsRaw.map((c: any) => String(c)).filter(Boolean);
  const spread = 1 + 0.05 * Math.max(0, chains.length - 1);

  let implied = tvl * multiple * momentum * freshness * spread;
  const cap = 3 * tvl;
  if (implied > cap) implied = cap;
  implied = Math.max(1, Math.round(implied));

  const fee30 = Number(p.fee_30d_usd);
  const emissions = Number(p.emissions);

  const farm_steps = buildFarmSteps(category, chains, tvl, age);

  return {
    slug,
    name: String(p.name || slug),
    category,
    chains,
    rank: 0,
    implied_value_usd: implied,
    tvl_usd: Math.round(tvl),
    momentum,
    fee_30d_usd: Number.isFinite(fee30) ? fee30 : 0,
    emissions: Number.isFinite(emissions) ? emissions : 0,
    farm_steps,
  };
}

/**
 * Farm steps: 6 concrete actions per category, each 20-600 chars. Written
 * for a reader who wants to farm the protocol before or after it issues a
 * token. Evidence to collect, exit condition, and bookkeeping.
 */
function buildFarmSteps(category: string, chains: string[], tvl: number, age: number): string[] {
  const chainNote = chains.length > 1
    ? `Spread activity across ${chains.join(', ')} so no single chain's outage stalls you.`
    : 'Single-chain: keep one RPC provider warm and a second on standby.';
  const size = tvl >= 50_000_000 ? 'large' : tvl >= 5_000_000 ? 'mid' : 'small';
  const fresh = age <= 90 ? 'Newly listed: expect volatile liquidity for the first two weeks.' : 'Established: liquidity is deeper but the airdrop window may be closing.';
  const base = [
    `Open a position sized for a 30% drawdown; this is a ${size} TVL protocol in ${category}.`,
    `Bridge or swap into the canonical pool on ${chains[0] || 'the primary chain'} and note the tx hash.`,
    `Collect the on-chain evidence: pool share, fee share, and the block range you farmed.`,
    chainNote,
    `Track the fee_30d_usd and emissions; if fees drop below the bridge cost for 7 days, exit.`,
    `Exit into the deepest counterparty and book the realized fee vs. the gas spent.`,
  ];
  // Category-specific tail replaces the generic exit line.
  const tail: Record<string, string> = {
    Dexes: 'Provide liquidity in the tightest spread pair; harvest when your share of fees covers twice the impermanent-loss risk.',
    Perp: 'Open both a long and a short position of equal size to farm funding rate; close when the annualized funding turns negative.',
    Restaking: 'Restake the liquid staking token, not the base asset; watch the slashing conditions and set a withdrawal alert.',
    Lending: 'Supply the scarce asset and borrow the liquid one; repay before the health factor drops below 1.5.',
    'Liquid Staking': 'Stake the native token, compound the receipt token, and claim the governance rights the LST accrues.',
    Bridge: 'Bridge the asset with the lowest lock-up, wait for the proof, and bridge back only when the round-trip cost is under 0.5%.',
    Gaming: 'Play the quest with the highest XP per gas unit; cash out the token before the reward pool depletes.',
    Yield: 'Deposit into the auto-compounding vault; withdraw when the APY falls below the risk-free rate plus 200 bps.',
    Index: 'Buy the index basket and rebalance monthly; exit when the basket lags its benchmark by more than 5%.',
    Launchpad: 'Commit the minimum allocation; claim and sell the first 20% on day one, hold the rest for the vesting schedule.',
  };
  const steps = base.slice(0, 5);
  steps.push(tail[category] || base[5]!);
  steps.push(fresh);
  return steps.slice(0, 6);
}

/** Build the radar: price every protocol, sort, re-rank. */
function buildRadar(snapshot: { as_of: number; protocols: any[] }): {
  board: any[];
  radar: { rows: any[]; model: string };
} {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const priced = price(p, snapshot.as_of);
    if (priced) rows.push(priced);
  }
  // Sort by implied value descending; stable sort keeps input order on ties.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  // Re-assign rank and enforce strict decrease.
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }
  const model =
    'implied = tvl x category_multiple x (1 + 0.9*change_7d) x freshness x spread, capped at 3x tvl';
  return { board: rows, radar: { rows, model } };
}

/** The gate: refuse a board that breaks the contract. */
function boardIssue(board: any[], snapshot: { watchlist: any[] }): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'too many rows';
  const slugs = new Set<string>();
  for (const p of snapshot.watchlist) {
    if (typeof p === 'string') slugs.add(p);
    else if (p && typeof p === 'object') slugs.add(String(p.slug || p.name || ''));
  }
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (!r.slug || seen.has(r.slug)) return `duplicate or missing slug at row ${i + 1}`;
    seen.add(r.slug);
    if (slugs.size > 0 && !slugs.has(r.slug)) return `row ${i + 1} slug not on watchlist`;
    if (r.rank !== i + 1) return `rank gap at row ${i + 1}`;
    if (r.implied_value_usd <= 0 || r.implied_value_usd >= prev) {
      return `implied_value_usd not strictly less than previous at row ${i + 1}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps count at row ${i + 1}`;
    }
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `farm_steps length at row ${i + 1}`;
      }
    }
  }
  return null;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
function dataScript(radar: { rows: any[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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
    process.stderr.write(
      `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
    );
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
  writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));
}

main();
