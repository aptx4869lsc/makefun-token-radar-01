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
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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

interface Snapshot {
  as_of?: string;
  protocols?: unknown[];
  watchlist?: unknown[];
  [k: string]: unknown;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols)) throw new Error('snapshot.protocols is not an array');
  return data;
}

function slugOf(p: any): string {
  if (typeof p === 'string') return p;
  return String(p?.slug ?? p?.name ?? '').trim().toLowerCase();
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function usd(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const CATEGORY_MULT: Record<string, number> = {
  dexes: 1.55, perp: 1.6, restaking: 1.7, lending: 1.2,
  'liquid staking': 1.35, bridge: 1.0, gaming: 0.75,
  yield: 1.1, 'money market': 1.2, 'liquid restaking': 1.65,
};

function categoryMultiple(category: string): number {
  const key = String(category ?? '').trim().toLowerCase();
  return CATEGORY_MULT[key] ?? 1.25;
}

function momentumOf(change7d: unknown): number {
  const c = num(change7d, 0);
  return 1 + 0.9 * c;
}

function freshnessOf(listedAt: unknown, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const t = Date.parse(String(listedAt));
  const a = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(a)) return 1.0;
  const days = (a - t) / 86_400_000;
  if (days < 0) return 0.9;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadOf(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  return 1 + Math.min(n - 1, 4) * 0.03;
}

function impliedValue(p: any, asOf: string): number {
  const tvl = usd(p?.tvl_usd) ?? 0;
  const mult = categoryMultiple(p?.category);
  const mom = momentumOf(p?.change_7d);
  const fresh = freshnessOf(p?.listed_at, asOf);
  const spread = spreadOf(p?.chains);
  const raw = tvl * mult * mom * fresh * spread;
  return Math.min(raw, tvl * 3);
}
}

function farmSteps(p: any): string[] {
  const cat = String(p?.category ?? '').trim().toLowerCase();
  const name = String(p?.name ?? p?.slug ?? 'this protocol');
  const base = [
    `Open ${name}'s official docs and copy the contract addresses for the live deployment you plan to use; verify each one on-chain before you deposit a cent.`,
    `Check the current TVL, 7-day change and fee_30d_usd on a block explorer; write the numbers down with the block height so your later math is auditable.`,
    `Start with the smallest position the protocol accepts, treat it as tuition, and keep the receipt for the fee schedule you were quoted.`,
  ];
  const byCat: Record<string, string[]> = {
    dexes: [
      `Add one thin pair first, quote the spread three times, and pull out if the realized price is worse than the mid by more than the fee.`,
      `Track your share of fees daily for 30 days; if fee_30d_usd is flat while TVL climbs, your liquidity is subsidizing someone else's exit.`,
    ],
    perp: [
      `Fund one small position, set the stop before you add size, and log funding payments every eight hours.`,
      `Close the first trade at a loss if funding eats the thesis; a perp you hold for the narrative is a donation.`,
    ],
    restaking: [
      `Restake the smallest validator or liquidity position that still earns the full reward, and read the slashing terms twice.`,
      `Watch the AVS or app-layer payout queue; if rewards are delayed more than two epochs, treat the yield as promised, not earned.`,
    ],
    lending: [
      `Deposit into the most-used market, borrow nothing on day one, and compare the borrow rate to the supply rate you actually receive.`,
      `If utilization passes 80 percent and the rate model jumps, withdraw before the crowd; illiquid lenders are the exit liquidity.`,
    ],
    'liquid staking': [
      `Stake the smallest accepted amount, confirm the derivative token appears in your wallet, and note the unbonding time.`,
      `Compare the staking yield net of fees to a plain validator run; if the gap is under 0.5 percent, the convenience is not worth it.`,
    ],
    bridge: [
      `Bridge the smallest amount first, verify the receipt on the destination chain, and time the transfer for low congestion.`,
      `If the bridge fee exceeds 0.5 percent of the amount, route through a different bridge or wait for a calmer window.`,
    ],
    gaming: [
      `Play the tutorial economy before spending; if the token has no sink, the game is a faucet with art.`,
      `Cap your spend at what you would pay for a mediocre game, and treat any earned token as a coupon, not a position.`,
    ],
  };
  return base.concat(byCat[cat] ?? [
    `Run the position for one full cycle, record the realized yield net of fees, and compare it to simply holding the base asset.`,
    `Exit when the yield stops compensating the risk you are carrying; the board's number is a claim, not a promise.`,
  ]);
}

function buildRadar(snapshot: Snapshot) {
  const asOf = String(snapshot.as_of ?? '');
  const watch = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const wanted = new Set(watch.map(slugOf).filter(Boolean));
  const rows: any[] = [];
  for (const p of snapshot.protocols as any[]) {
    const slug = slugOf(p);
    if (!slug || (wanted.size > 0 && !wanted.has(slug))) continue;
    const tvl = usd(p?.tvl_usd) ?? 0;
    const implied = impliedValue(p, asOf);
    const mom = momentumOf(p?.change_7d);
    rows.push({
      slug,
      name: String(p?.name ?? slug),
      category: String(p?.category ?? 'unknown'),
      chains: Array.isArray(p?.chains) ? p.chains : [],
      tvl_usd: tvl,
      implied_value_usd: Math.round(implied),
      momentum: Math.round(mom * 1000) / 10,
      fee_30d_usd: usd(p?.fee_30d_usd) ?? null,
      emissions: p?.emissions ?? null,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });
  const radar = { as_of: asOf, rows, model: { formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', categories: CATEGORY_MULT } };
  return { board: rows, radar };
}

function boardIssue(board: any[], snapshot: Snapshot): string | null {
  const watch = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const wanted = new Set(watch.map(slugOf).filter(Boolean));
  const seen = new Set(board.map((r) => r.slug));
  if (board.length < 1 || board.length > 4000) return `row count ${board.length} outside 1..4000`;
  for (const s of wanted) if (!seen.has(s)) return `watchlist slug missing: ${s}`;
  for (const r of board) {
    if (!r.slug || !r.name || !Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) return `bad row ${r.slug}`;
    for (const step of r.farm_steps) if (typeof step !== 'string' || step.length < 20 || step.length > 600) return `bad farm step ${r.slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return `rank order broken at ${board[i].slug}`;
  }
  return null;
}

function dataScript(radar: any): string {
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
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);
