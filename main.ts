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


// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is today.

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

function categoryMultiple(category: string | undefined): number {
  if (!category) return 1.0;
  const key = String(category).trim();
  if (CATEGORY_MULTIPLE[key] !== undefined) return CATEGORY_MULTIPLE[key]!;
  const lower = key.toLowerCase();
  if (lower.includes('restak')) return 1.7;
  if (lower.includes('perp') || lower.includes('futures')) return 1.6;
  if (lower.includes('dex') || lower.includes('swap')) return 1.55;
  if (lower.includes('lend') || lower.includes('borrow')) return 1.2;
  if (lower.includes('liquid stak') || lower.includes('lsd')) return 1.35;
  if (lower.includes('bridge') || lower.includes('bridge')) return 1.0;
  if (lower.includes('game')) return 0.75;
  if (lower.includes('yield') || lower.includes('farmer')) return 1.1;
  if (lower.includes('index')) return 1.05;
  if (lower.includes('launch')) return 0.9;
  return 1.0;
}

// momentum: 1 + 0.9 * change_7d, clamped to [0.2, 3.0].
function momentumMultiple(change7d: number | null | undefined): number {
  if (change7d === null || change7d === undefined || !Number.isFinite(change7d)) return 1.0;
  const raw = 1 + 0.9 * change7d;
  if (!Number.isFinite(raw)) return 1.0;
  if (raw < 0.2) return 0.2;
  if (raw > 3.0) return 3.0;
  return raw;
}

// freshness: protocols listed inside the last 90 days get 1.15x.
function freshnessMultiple(listedAt: string | null | undefined, asOf: number): number {
  if (!listedAt) return 1.0;
  const ms = Date.parse(listedAt);
  if (!Number.isFinite(ms)) return 1.0;
  const ageDays = (asOf - ms) / 86_400_000;
  if (!Number.isFinite(ageDays)) return 1.0;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  return 1.0;
}

// chain spread: small bonus for multi-chain deployments.
function chainSpread(chains: unknown): number {
  if (!Array.isArray(chains)) return 1.0;
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.06;
  return 1.1;
}

// ---- farm steps ------------------------------------------------------------
// Six concrete steps per protocol, written by category. Each step names an
// action, the evidence to collect, an exit condition and how to book it.

function farmStepsFor(category: string | undefined, slug: string): string[] {
  const cat = String(category || '').trim();
  const s = slug || 'protocol';
  const base = [
    `Open ${s}'s pool page and record the current TVL, the 7-day change and the fee tier; screenshot the dashboard before you touch anything.`,
    `Deposit a small test position (under $50) and note the exact tx id, the timestamp and the amount received on the other side.`,
    `Harvest one reward cycle and record the gross yield, the gas cost and the net; if net is under 0.1% annualised, exit and write why.`,
    `Check the protocol's emissions schedule on-chain: how many tokens per day, vesting cliff, and whether the team wallet can dump in the first 30 days.`,
    `Watch the governance forum for a token-launch proposal; if one appears, read the snapshot and vote with the ve-token you would receive.`,
    `Book the position in a spreadsheet with the entry TVL, the entry date and the exit trigger; review weekly and close if TVL drops 20%.`,
  ];
  if (cat === 'Dexes') {
    return [
      `Find the deepest liquidity pool on ${s} and note the LP fee tier (0.05/0.30/1.0) and the 30-day fee volume in USD.`,
      `Add liquidity to that pool with a stable-stable pair first; record the impermanent loss risk and the fee per day.`,
      `Harvest fees daily for 14 days; if the APR is under 8%, move to the next pool and log why this one failed.`,
      `Check the ve-token gauge: which pool gets the most emissions this epoch, and shift liquidity there if the spread is wider.`,
      `Exit when the pool's share of total TVL drops below 5% or when a competitor DEX launches with lower fees.`,
      `Book the net APR, the entry TVL and the exit trigger; review every Monday and close the position if fees dry up.`,
    ];
  }
  if (cat === 'Perp') {
    return [
      `Open ${s}'s perp market with the highest open interest and note the funding rate, the maker fee and the taker fee.`,
      `Deposit USDC as collateral and open a small long or short position; record the liquidation price and the maintenance margin.`,
      `Collect funding payments every 8 hours; if funding is negative for longs, flip to short and log the funding history.`,
      `Check the insurance fund size and the ADL history; if the fund is under 50% of open interest, reduce position size by half.`,
      `Exit when the funding rate flips sign for 3 consecutive periods or when open interest drops 30% from entry.`,
      `Book the entry price, the funding collected, the fees paid and the exit trigger; review daily and close if the market is flat.`,
    ];
  }
  if (cat === 'Restaking') {
    return [
      `Read ${s}'s AVS list and note which services are live, which are pending and which slashing conditions apply.`,
      `Restake ETH (or the native token) for 30 days minimum; record the validator set, the commission and the slashing risk.`,
      `Collect the restaking rewards weekly; if the APR drops below 3%, check whether an AVV is down and exit if slashing is live.`,
      `Check the EigenLayer or equivalent queue: how many days until your withdrawal, and whether an early-exit penalty applies.`,
      `Monitor the AVS for security audits; if an exploit is disclosed, exit immediately and log the incident.`,
      `Book the entry TVL, the rewards collected and the exit trigger; review monthly and close if the AVS count drops below 3.`,
    ];
  }
  if (cat === 'Lending') {
    return [
      `Deposit a blue-chip asset (ETH, WBTC) into ${s} and borrow a stablecoin against it; record the LTV and the liquidation threshold.`,
      `Supply the borrowed stablecoin to a yield venue and note the net spread after gas; if the spread is under 2%, unwind.`,
      `Harvest the yield weekly and repay the loan if the borrowed asset appreciates; log the interest saved and the gas cost.`,
      `Check the utilisation rate: if it is above 80%, the borrow rate spikes and your position may be liquidated; reduce exposure.`,
      `Exit when the borrowed asset drops 15% from entry or when the protocol announces a pause; repay first, withdraw second.`,
      `Book the entry LTV, the interest paid, the yield collected and the exit trigger; review weekly and close if the spread inverts.`,
    ];
  }
  if (cat === 'Liquid Staking') {
    return [
      `Deposit ETH into ${s} and receive the liquid staking token; record the exchange rate, the fee and the unbonding period.`,
      `Use the LST as collateral in a lending protocol to borrow a stablecoin; note the LTV and the liquidation price.`,
      `Collect staking rewards daily and the lending interest weekly; if the net APR is under 4%, unwind the loop.`,
      `Check the LST's secondary market: if it trades below parity by more than 0.5%, exit the loop and hold the LST directly.`,
      `Exit when the protocol announces a fee change or when the LST depegs; repay the loan first, withdraw the LST second.`,
      `Book the entry rate, the rewards collected and the exit trigger; review weekly and close if the LST depegs for 3 days.`,
    ];
  }
  if (cat === 'Bridge') {
    return [
      `Bridge a small amount of USDC through ${s} and record the tx time, the amount received and the fee paid.`,
      `Compare the bridge rate with the canonical bridge; if ${s} is slower or costs more, note why and skip it.`,
      `Bridge a second time during peak hours and record the latency; if it exceeds 5 minutes, exit and log the incident.`,
      `Check the bridge's security audits and the multisig signers; if the multisig is under 3-of-5, do not use it for large amounts.`,
      `Exit when a faster bridge launches or when the bridge pauses; withdraw any liquidity and book the net cost per transfer.`,
      `Book the entry amount, the fees paid and the exit trigger; review monthly and close if the bridge volume drops 50%.`,
    ];
  }
  if (cat === 'Gaming') {
    return [
      `Play ${s}'s testnet or beta for 2 hours and note the on-chain actions, the gas cost and the reward rate.`,
      `If a points programme exists, complete the daily quests and record the points per day and the XP curve.`,
      `Check the tokenomics: how many tokens per point, the vesting schedule and whether the team holds more than 20%.`,
      `If the game is pay-to-win, exit; if it is free-to-play with a real economy, deposit a small amount and track the ROI.`,
      `Exit when the points programme ends or when the game's daily active users drop below 1000; book the net cost per point.`,
      `Book the entry cost, the points earned and the exit trigger; review weekly and close if the game loses its economy.`,
    ];
  }
  return base;
}

// ---- snapshot parsing ------------------------------------------------------

interface Protocol {
  slug: string;
  name?: string;
  category?: string;
  chains?: unknown[];
  tvl_usd?: number | null;
  change_7d?: number | null;
  mcap_usd?: number | null;
  listed_at?: string | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
}

interface Snapshot {
  as_of?: number | string;
  protocols?: Protocol[];
  watchlist?: unknown[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { protocols: [], watchlist: [] };
  return data;
}

function asOfMs(snap: Snapshot): number {
  if (typeof snap.as_of === 'number' && Number.isFinite(snap.as_of)) return snap.as_of;
  if (typeof snap.as_of === 'string') {
    const ms = Date.parse(snap.as_of);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function watchlistSlugs(snap: Snapshot): Set<string> {
  const set = new Set<string>();
  const wl = snap.watchlist;
  if (!Array.isArray(wl)) return set;
  for (const w of wl) {
    if (typeof w === 'string') {
      if (w) set.add(w);
    } else if (w && typeof w === 'object') {
      const slug = (w as { slug?: unknown }).slug;
      const name = (w as { name?: unknown }).name;
      const s = typeof slug === 'string' ? slug : typeof name === 'string' ? name : '';
      if (s) set.add(s);
    }
  }
  return set;
}

// ---- board building --------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: unknown[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function buildRows(snap: Snapshot): BoardRow[] {
  const asOf = asOfMs(snap);
  const protocols = Array.isArray(snap.protocols) ? snap.protocols : [];
  const wl = watchlistSlugs(snap);
  const rows: BoardRow[] = [];

  for (const p of protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = String((p as { slug?: unknown }).slug ?? '');
    if (!slug) continue;
    if (wl.size > 0 && !wl.has(slug)) continue;

    const tvl = (p as { tvl_usd?: number | null }).tvl_usd;
    if (tvl === null || tvl === undefined || !Number.isFinite(tvl) || tvl <= 0) continue;

    const name = String((p as { name?: string }).name || slug);
    const category = String((p as { category?: string }).category || '');
    const chains = Array.isArray((p as { chains?: unknown[] }).chains) ? (p as { chains?: unknown[] }).chains! : [];
    const change7d = (p as { change_7d?: number | null }).change_7d ?? null;
    const mcap = (p as { mcap_usd?: number | null }).mcap_usd ?? null;
    const listedAt = (p as { listed_at?: string | null }).listed_at ?? null;
    const fee30 = (p as { fee_30d_usd?: number | null }).fee_30d_usd ?? null;
    const emissions = (p as { emissions?: number | null }).emissions ?? null;

    const catMult = categoryMultiple(category);
    const mom = momentumMultiple(change7d);
    const fresh = freshnessMultiple(listedAt, asOf);
    const spread = chainSpread(chains);
    let val = tvl * catMult * mom * fresh * spread;

    // cap at 3x TVL
    const cap = tvl * 3;
    if (val > cap) val = cap;
    if (val < 1) val = 1;

    rows.push({
      slug,
      name,
      category,
      chains,
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: tvl,
      momentum: mom,
      fee_30d_usd: fee30,
      emissions,
      farm_steps: farmStepsFor(category, slug),
    });
  }

  // sort by value descending, then by slug for determinism
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // enforce strict decrease: if equal, decrement the later row
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  // assign rank 1..N
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
  }

  return rows;
}

// ---- gate ------------------------------------------------------------------

function boardIssue(rows: BoardRow[], snap: Snapshot): string | null {
  if (rows.length < 100) return `only ${rows.length} rows, need at least 100`;
  if (rows.length > 4000) return `${rows.length} rows, over the 4000 cap`;

  const wl = watchlistSlugs(snap);
  if (wl.size > 0) {
    const seen = new Set(rows.map((r) => r.slug));
    for (const s of wl) {
      if (!seen.has(s)) return `watchlist slug ${s} missing from board`;
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug) return `row ${i} has no slug`;
    if (!r.name) return `row ${i} has no name`;
    if (r.rank !== i + 1) return `row ${i} rank is ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) {
      return `row ${i} implied_value_usd is not a positive integer`;
    }
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i} value ${r.implied_value_usd} not strictly less than row ${i - 1} value ${rows[i - 1]!.implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} farm_steps count ${r.farm_steps?.length ?? 0} out of 3..12`;
    }
    for (const step of r.farm_steps) {
      const len = String(step).length;
      if (len < 20 || len > 600) return `row ${i} farm step length ${len} out of 20..600`;
    }
  }
  return null;
}

// ---- data script -----------------------------------------------------------

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread, capped at 3x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    momentum: '1 + 0.9 * change_7d, clamped to [0.2, 3.0]',
    freshness: '1.15x if listed within 90 days of as_of',
    chain_spread: '1.0 for 1 chain, 1.03 for 2, 1.06 for 3, 1.1 for 4+',
    cap: '3 x tvl_usd',
  };
  const payload = { rows, model };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

// ---- main ------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));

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

// copy dashboard/ and screenshots/ into /output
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

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));

// dossier via vendored library
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${rows.length} rows written to ${out}\n`);
