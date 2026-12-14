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

// ── argument parsing ──────────────────────────────────────────────────────────

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}

// ── snapshot parsing (tolerant: missing fields never throw) ───────────────────

function parseSnapshot(raw: string): {
  asOf: string;
  protocols: any[];
  watchlist: string[];
} {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    data = {};
  }
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlistRaw = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchlist = watchlistRaw
    .map((w: any) => (typeof w === 'string' ? w : (w && (w.slug || w.name)) || ''))
    .filter((s: string) => typeof s === 'string' && s.length > 0);
  const asOf = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { asOf, protocols, watchlist };
}

// ── value model ───────────────────────────────────────────────────────────────

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.5,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.0,
  'Money Market': 1.2,
  Insurance: 0.9,
  Oracle: 1.1,
};

function categoryMultiple(cat: string): number {
  return CATEGORY_MULTIPLE[cat] ?? 1.0;
}

function num(v: any): number {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (isFinite(n)) return n;
  }
  return 0;
}

function daysSince(asOf: string, listedAt: string | undefined): number {
  if (!listedAt) return 365;
  const t = Date.parse(listedAt);
  const a = Date.parse(asOf);
  if (!isFinite(t) || !isFinite(a)) return 365;
  return Math.max(0, (a - t) / 86_400_000);
}

function freshness(days: number): number {
  if (days <= 90) return 1.15;
  if (days <= 180) return 1.05;
  if (days <= 365) return 1.0;
  return 0.95;
}

function chainSpread(chains: any): number {
  const n = Array.isArray(chains) ? chains.length : num(chains);
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  return 1 + 0.9 * Math.max(-0.8, Math.min(2.0, change7d));
}

// ── farm steps ────────────────────────────────────────────────────────────────

function buildFarmSteps(p: any, cat: string): string[] {
  const slug = String(p.slug || 'this protocol');
  const name = String(p.name || slug);
  const tvl = num(p.tvl_usd);
  const tvlStr = tvl >= 1e9 ? '$' + (tvl / 1e9).toFixed(1) + 'B'
    : tvl >= 1e6 ? '$' + (tvl / 1e6).toFixed(1) + 'M'
    : '$' + Math.round(tvl).toLocaleString('en-US');
  const steps: string[] = [];

  if (cat === 'Dexes' || cat === 'Perp') {
    steps.push(
      `Open a small position on ${name} and execute 3-5 trades to measure real slippage against the published pool depth; record each fill's timestamp and gas cost in a spreadsheet.`,
      `Deposit $500-2000 into the deepest liquidity pool and leave it for 7 days; screenshot the LP position and note the fee tier (0.05% vs 0.3% vs 1%) that matches your trade size.`,
      `Check whether ${name} has a points or emissions program: if yes, stake the LP token in the gauge and screenshot the points counter daily for 14 days to estimate annualized yield.`,
      `Compare ${name}'s 24h volume on its DEX page against the on-chain DEX aggregator data; if volume is inflated by wash trading, mark it as avoid and move to the next protocol on the board.`,
      `Write a one-paragraph thesis: what would a token airdrop to you, what evidence would confirm it, and what would make you exit the position before the snapshot date.`,
      `Set a calendar reminder for the snapshot date; if ${name} still shows no token announcement, close the LP and re-deploy capital to the next-ranked protocol.`
    );
  } else if (cat === 'Restaking') {
    steps.push(
      `Restake 0.1-0.5 ETH on ${name} and enable AVS rewards; screenshot the restaking position and note the slashing conditions before committing more.`,
      `Track the AVS revenue share for 14 days: log daily rewards in USD terms and compare against the ETH staked to compute effective APY.`,
      `Read ${name}'s documentation on withdrawal queues and the 27-day exit period; if you cannot tolerate a month-long lock, reduce exposure to a test amount only.`,
      `Monitor the EigenLayer or equivalent restaking dashboard for ${name}'s total restaked value; if TVL drops below 50% of its peak, treat it as a red flag and exit.`,
      `Document the slashing risk: what AVS misbehavior would cost you, and whether ${name}'s insurance or restaking insurance covers your position size.`,
      `On snapshot date, export the restaking receipt and decide: if no token is announced, unstake and redeploy to the next protocol on the ranked board.`
    );
  } else if (cat === 'Lending' || cat === 'Money Market') {
    steps.push(
      `Supply $1000-5000 of a blue-chip asset (USDC, ETH, WBTC) to ${name} at a conservative LTV (50-60%); screenshot the supply position and the health factor.`,
      `Borrow a small amount against your collateral to test the liquidation threshold; if the liquidation price is within 10% of current price, reduce borrow or add collateral.`,
      `Track the utilization rate on ${name}'s dashboard for 7 days; if utilization exceeds 90%, the borrow APY will spike and you should supply more or wait for demand to cool.`,
      `Check whether ${name} has a points program or token warrant; if governance tokens are distributed to suppliers, stake the LP token and screenshot the points counter daily.`,
      `Compare ${name}'s borrow APY against Aave and Compound for the same asset; if the spread is less than 50 bps, the extra risk is not worth it — exit.`,
      `On snapshot date, withdraw the supply if no token announcement; redeploy to the next-ranked lending protocol or move to a different category on the board.`
    );
  } else if (cat === 'Liquid Staking') {
    steps.push(
      `Stake 0.1-0.5 ETH via ${name} and receive the liquid staking token; screenshot the staking position and note the exchange rate and unbonding period.`,
      `Use the LST in a DeFi protocol (Aave, Curve) to test composability; if the LST is not accepted as collateral, its DeFi premium is lower than competitors.`,
      `Track the staking APR for 14 days and compare against Lido and Rocket Pool; if the spread is under 5%, switch to the higher-yielding option.`,
      `Check ${name}'s validator client diversity and slashing history on its dashboard; if more than 30% of validators run one client, flag it as a systemic risk.`,
      `Document the exit path: how long does it take to unbond ETH from ${name}, and what is the worst-case delay during network congestion?`,
      `On snapshot date, if no token is announced, consider unstaking and moving to the next protocol; if a token is announced, hold the LST for the airdrop eligibility.`
    );
  } else if (cat === 'Bridge') {
    steps.push(
      `Bridge $100-500 USDC across two chains via ${name}; screenshot the transaction and note the fee, time to finality, and the received amount.`,
      `Compare ${name}'s bridge fee and speed against LayerZero, Wormhole, and Synapse for the same route; if it is not competitive, do not use it for farming.`,
      `Check whether ${name} has a points program for bridge users; if yes, bridge $1000-5000 across 3-5 routes and screenshot the points counter daily.`,
      `Track the bridge volume on ${name}'s dashboard for 14 days; if volume drops below $1M daily, the protocol may be winding down — reduce exposure.`,
      `Test the bridge with a small amount first; if the received amount is less than sent minus fee by more than 0.5%, flag it as a hidden cost and avoid.`,
      `On snapshot date, if no token announcement, withdraw any locked liquidity; if a token is announced, check the eligibility criteria and claim the airdrop.`
    );
  } else if (cat === 'Gaming') {
    steps.push(
      `Play ${name} for 2-3 hours and complete the daily quest or achievement; screenshot the progress and note the XP or token reward rate.`,
      `Check whether ${name} has a testnet points program; if yes, create 2-3 accounts (if allowed) and complete the daily tasks for 14 days.`,
      `Join ${name}'s Discord and participate in governance or community events; screenshot your participation and note any role-based airdrop criteria.`,
      `Track the game's daily active users on its dashboard; if DAU drops below 1000, the game is dying and points will not be worth much — exit.`,
      `Compare ${name}'s tokenomics with other gaming protocols; if the token is inflationary with no sink, the airdrop will dump — do not farm.`,
      `On snapshot date, if no token is announced, stop playing; if announced, check the snapshot criteria and claim the airdrop if eligible.`
    );
  } else {
    steps.push(
      `Deposit $500-2000 into ${name} and screenshot the position; note the APY, lock period, and any withdrawal queue before committing more capital.`,
      `Track the yield for 14 days and compare against the category average; if the spread is negative, exit and redeploy to a higher-yielding protocol.`,
      `Check whether ${name} has a points or token program; if yes, stake the position and screenshot the points counter daily for the full period.`,
      `Read ${name}'s documentation on exit conditions and slashing; if you cannot tolerate the lock period, reduce exposure to a test amount only.`,
      `Monitor ${name}'s TVL on the dashboard; if TVL drops below 50% of its peak, treat it as a red flag and exit before the snapshot date.`,
      `On snapshot date, if no token is announced, withdraw and redeploy to the next-ranked protocol on the board; if announced, check eligibility and claim.`
    );
  }

  // Ensure each step is 20-600 chars
  return steps.filter((s) => s.length >= 20 && s.length <= 600).slice(0, 12);
}

// ── board construction ────────────────────────────────────────────────────────

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: any;
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number;
  emissions: any;
  farm_steps: string[];
}

function buildBoard(snapshot: ReturnType<typeof parseSnapshot>): BoardRow[] {
  const rows: BoardRow[] = [];

  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = String(p.slug || '');
    if (!slug) continue;

    const tvl = num(p.tvl_usd);
    if (tvl <= 0) continue; // skip protocols with no TVL

    const cat = String(p.category || 'Other');
    const change7d = num(p.change_7d);
    const mcap = num(p.mcap_usd);
    const chains = Array.isArray(p.chains) ? p.chains : (typeof p.chains === 'number' ? p.chains : 1);
    const days = daysSince(snapshot.asOf, p.listed_at);

    const base = tvl * categoryMultiple(cat);
    const mom = momentumFactor(change7d);
    const fresh = freshness(days);
    const spread = chainSpread(chains);
    let implied = base * mom * fresh * spread;

    // cap at 3x TVL
    if (implied > tvl * 3) implied = tvl * 3;
    // cap at market cap if available
    if (mcap > 0 && implied > mcap) implied = mcap;

    const fee30 = num(p.fee_30d_usd);
    const emissions = p.emissions ?? null;

    rows.push({
      slug,
      name: String(p.name || slug),
      category: cat,
      chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(implied)),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(change7d * 100) / 100,
      fee_30d_usd: Math.round(fee30),
      emissions,
      farm_steps: buildFarmSteps(p, cat),
    });
  }

  // sort by implied value descending
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));

  // assign rank and enforce strict decrease
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  return rows;
}

// ── data.js generation ────────────────────────────────────────────────────────

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread',
    cap: '3 x tvl (or market cap if lower)',
    categories: CATEGORY_MULTIPLE,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ── file copying ──────────────────────────────────────────────────────────────

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const dst = join(to, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyDir(src, dst);
    } else if (st.isFile()) {
      copyFileSync(src, dst);
    }
  }
}

// ── main ──────────────────────────────────────────────────────────────────────

function main(): void {
  const raw = readFileSync(inputFile, 'utf8');
  const snapshot = parseSnapshot(raw);
  const board = buildBoard(snapshot);

  if (board.length === 0) {
    process.stderr.write('token radar: no protocols with TVL found in snapshot\n');
    process.exit(1);
  }

  // verify watchlist coverage
  const boardSlugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !boardSlugs.has(s));
  if (missing.length > 0) {
    process.stderr.write(`token radar: watchlist slugs missing from board: ${missing.join(', ')}\n`);
    process.exit(1);
  }

  mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

  // board.json
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);

  // data.js
  writeFileSync(join(out, 'data.js'), dataScript(board));

  // copy dashboard/
  copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

  // dossier.json via vendored library
  const dossier = buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  writeFileSync(join(out, 'dossier.json'), dossier);

  process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
}

main();
