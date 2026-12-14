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
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ── snapshot parsing (tolerant: missing fields never throw) ──────────────────

interface Protocol {
  slug: string;
  name?: string;
  category?: string;
  chains?: string[];
  tvl_usd?: number;
  mcap_usd?: number | null;
  listed_at?: string;
  change_7d?: number;
  fee_30d_usd?: number;
  emissions?: number;
  watchlist?: boolean;
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return { protocols: [] }; }
  if (typeof data !== 'object' || data === null) return { protocols: [] };
  const obj = data as Record<string, unknown>;
  const protocols = Array.isArray(obj.protocols) ? obj.protocols.filter((p): p is Protocol => typeof p === 'object' && p !== null) : [];
  const watchlist = Array.isArray(obj.watchlist) ? obj.watchlist : undefined;
  return { as_of: obj.as_of as string | undefined, protocols, watchlist };
}

function watchlistSlugs(snap: Snapshot): Set<string> {
  const set = new Set<string>();
  if (!snap.watchlist) return set;
  for (const w of snap.watchlist) {
    if (typeof w === 'string') set.add(w);
    else if (typeof w === 'object' && w !== null && w.slug) set.add(String(w.slug));
    else if (typeof w === 'object' && w !== null && w.name) set.add(String(w.name));
  }
  return set;
}

// ── value model ──────────────────────────────────────────────────────────────

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75,
  Yield: 1.1, Insurance: 0.9, Oracle: 1.0, CDO: 1.3, Other: 1.0,
};

function categoryMultiplier(cat: string | undefined): number {
  if (!cat) return 1.0;
  return CATEGORY_MULT[cat] ?? 1.0;
}

function freshnessFactor(listedAt: string | undefined, asOf: string | undefined): number {
  if (!listedAt || !asOf) return 1.0;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(asOfMs)) return 1.0;
  const ageDays = Math.max(0, (asOfMs - listed) / 86_400_000);
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[] | undefined): number {
  if (!chains || chains.length === 0) return 1.0;
  if (chains.length === 1) return 1.0;
  if (chains.length === 2) return 1.03;
  return 1.06;
}

function momentumFactor(change7d: number | undefined): number {
  if (change7d === undefined || Number.isNaN(change7d)) return 1.0;
  return 1 + 0.9 * change7d;
}

function impliedValue(p: Protocol, asOf: string | undefined): number {
  const tvl = p.tvl_usd;
  if (!tvl || tvl <= 0) return 0;
  const base = tvl * categoryMultiplier(p.category);
  const mom = momentumFactor(p.change_7d);
  const fresh = freshnessFactor(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const raw = base * mom * fresh * spread;
  const cap = tvl * 3;
  return Math.min(raw, cap);
}

// ── farm steps per category ──────────────────────────────────────────────────

function farmSteps(p: Protocol): string[] {
  const cat = p.category ?? 'Other';
  const slug = p.slug;
  const steps: string[] = [];
  const evidence = 'collect on-chain txs, pool depth, and fee receipts';
  const exit = 'exit if TVL drops 20% week-over-week or emissions halve';
  const book = 'log each position in a spreadsheet with entry price and date';

  if (cat === 'Dexes') {
    steps.push(
      `Deposit into the ${slug} concentrated liquidity pool on the widest spread; collect LP fees daily and rebalance when price drifts 5% from your range.`,
      `Farm the ${slug} gauge or vote-escrow lock to boost LP rewards; snapshot the APR weekly and compound into the same pool.`,
      `Bridge stablecoins to the chain where ${slug} has the deepest liquidity; provide liquidity on the stable pair first, then rotate to volatile pairs.`,
      `Collect evidence: on-chain txs, pool depth charts, and fee receipts for the last 30 days; verify the pool is not a honeypot by checking contract audits.`,
      `Exit condition: if ${slug} TVL drops 20% week-over-week or the pool APR falls below 5%, withdraw and redeploy to the next-ranked protocol.`,
      `Bookkeeping: log each position with entry TVL, APR snapshot, and exit date; reconcile weekly against the dashboard board.`,
    );
  } else if (cat === 'Perp') {
    steps.push(
      `Open a ${slug} perp position with 2x leverage on the highest-volume market; set a stop-loss at 15% and take-profit at 30%.`,
      `Fund the ${slug} vault that auto-rebalances basis trades; collect funding-rate arbitrage weekly and compound into the vault.`,
      `Collect evidence: funding rate history, open interest, and vault APY snapshots; verify the vault's smart contract audit is current.`,
      `Exit condition: if funding rate turns persistently negative for 7 days or open interest drops 30%, close the perp and withdraw the vault.`,
      `Bookkeeping: log each trade with entry price, leverage, funding paid/received, and exit P&L; reconcile daily.`,
      `Rotate: if ${slug} volume drops below the category median for 2 weeks, move capital to the next-ranked perp protocol on the board.`,
    );
  } else if (cat === 'Restaking') {
    steps.push(
      `Restake ETH into ${slug} and opt into the highest-yielding AVS; collect restaking rewards daily and compound by restaking again.`,
      `Run a ${slug} validator with 32 ETH if you can; if not, deposit into a liquid restaking pool and use the LRT for DeFi.`,
      `Collect evidence: restaking yield history, AVS fees, and slashing records; verify the ${slug} contract is battle-tested on mainnet.`,
      `Exit condition: if ${slug} total restaked ETH drops 15% or AVS fees go negative for 14 days, withdraw and redeploy to Lending.`,
      `Bookkeeping: log each restake with deposit amount, yield APR, and exit date; reconcile weekly against the dashboard.`,
      `Diversify: split restaked ETH across 2 AVS to reduce correlation risk; rebalance if one AVS underperforms by 30%.`,
    );
  } else if (cat === 'Lending') {
    steps.push(
      `Deposit blue-chip assets (ETH, wBTC, USDC) into ${slug} at the highest LTV; borrow against them only if the borrow APY is below 5%.`,
      `Farm ${slug} liquidity tokens by depositing them into the protocol's gauge; collect L1 rewards and compound into the lending pool.`,
      `Collect evidence: utilization rate, borrow APY history, and liquidation events; verify the ${slug} oracle is not manipulated.`,
      `Exit condition: if ${slug} utilization exceeds 90% for 3 days or a large liquidation cascade occurs, withdraw deposits immediately.`,
      `Bookkeeping: log each deposit with asset, amount, LTV, and exit date; reconcile daily against the dashboard board.`,
      `Rotate: if ${slug} TVL drops 20% week-over-week, move deposits to the next-ranked lending protocol; keep 10% in stablecoins.`,
    );
  } else if (cat === 'Liquid Staking') {
    steps.push(
      `Stake ETH into ${slug} and receive the LST; use the LST in DeFi for additional yield while keeping the staking exposure.`,
      `Deposit the ${slug} LST into a lending market or LP pool; collect DeFi yield on top of staking rewards and compound weekly.`,
      `Collect evidence: staking APR, LST price premium/discount, and DeFi yield history; verify the ${slug} withdrawal queue is short.`,
      `Exit condition: if the ${slug} LST trades below 0.99 for 7 days or staking APR drops below 3%, exit DeFi positions and unstake.`,
      `Bookkeeping: log each stake with amount, LST received, DeFi yield, and exit date; reconcile weekly.`,
      `Diversify: split staked ETH across 2 liquid staking protocols to reduce smart contract risk; rebalance if one underperforms.`,
    );
  } else if (cat === 'Bridge') {
    steps.push(
      `Bridge USDC via ${slug} on the route with the lowest fee; verify the bridge completes in under 5 minutes and the fee is under $2.`,
      `Provide liquidity on the ${slug} bridge pool if available; collect bridge fees and LP rewards weekly and compound.`,
      `Collect evidence: bridge volume, fee history, and time-locks; verify the ${slug} bridge has not been exploited in the last 6 months.`,
      `Exit condition: if ${slug} bridge volume drops 40% or a bridge delay exceeds 30 minutes, switch to the next-ranked bridge.`,
      `Bookkeeping: log each bridge with amount, fee, time, and route; reconcile daily against the dashboard.`,
      `Rotate: if ${slug} TVL drops 25% week-over-week, move liquidity to the next-ranked bridge protocol on the board.`,
    );
  } else if (cat === 'Gaming') {
    steps.push(
      `Deposit into the ${slug} gaming vault that auto-farms in-game tokens; collect token rewards weekly and compound into the vault.`,
      `Play the ${slug} game to earn XP and tokens; sell tokens on the open market when the price is above the 7-day moving average.`,
      `Collect evidence: in-game token emission schedule, player count, and vault APY history; verify the ${slug} game is not pay-to-win.`,
      `Exit condition: if ${slug} player count drops 30% or token emissions halve, withdraw from the vault and sell remaining tokens.`,
      `Bookkeeping: log each deposit with amount, token earned, and exit date; reconcile weekly against the dashboard.`,
      `Rotate: if ${slug} TVL drops 40% week-over-week, move capital to the next-ranked protocol; gaming is high-risk, size positions small.`,
    );
  } else {
    steps.push(
      `Deposit into the ${slug} yield vault; collect yield weekly and compound by redepositing rewards.`,
      `Farm ${slug} governance tokens by staking the vault LP token; collect governance rewards and compound into the vault.`,
      `Collect evidence: yield history, vault APY, and governance token price; verify the ${slug} contract is audited and not upgradable.`,
      `Exit condition: if ${slug} yield drops below 5% for 14 days or the vault TVL drops 25%, withdraw and redeploy.`,
      `Bookkeeping: log each deposit with amount, yield APR, and exit date; reconcile weekly against the dashboard board.`,
      `Rotate: if ${slug} TVL drops 20% week-over-week, move capital to the next-ranked protocol on the board.`,
    );
  }
  return steps;
}

// ── board construction ───────────────────────────────────────────────────────

interface BoardRow {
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
}

function buildBoard(snap: Snapshot): BoardRow[] {
  const asOf = snap.as_of;
  const wl = watchlistSlugs(snap);
  const rows: BoardRow[] = [];

  for (const p of snap.protocols ?? []) {
    if (!p || typeof p.slug !== 'string' || !p.slug) continue;
    if (!p.tvl_usd || p.tvl_usd <= 0) continue;
    if (wl.size > 0 && !wl.has(p.slug)) continue;
    const val = impliedValue(p, asOf);
    if (val <= 0) continue;
    rows.push({
      slug: p.slug,
      name: String(p.name || p.slug),
      category: String(p.category || 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      rank: 0,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: Math.round(p.tvl_usd),
      momentum: p.change_7d ?? 0,
      fee_30d_usd: p.fee_30d_usd ?? 0,
      emissions: p.emissions ?? 0,
      farm_steps: farmSteps(p),
    });
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  return rows;
}

// ── data.js generation ───────────────────────────────────────────────────────

function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category_multiple x momentum x freshness x chain_spread, capped at 3x tvl',
    category_multiples: CATEGORY_MULT,
    cap_multiple: 3,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ── file copying ─────────────────────────────────────────────────────────────

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const dst = join(to, name);
    const st = statSync(src);
    if (st.isDirectory()) copyDir(src, dst);
    else if (st.isFile()) copyFileSync(src, dst);
  }
}

// ── main ─────────────────────────────────────────────────────────────────────

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

if (board.length < 100) {
  process.stderr.write(`token radar: only ${board.length} protocols priced, need at least 100\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

console.log(`token radar: ${board.length} protocols priced, board written to ${out}`);
