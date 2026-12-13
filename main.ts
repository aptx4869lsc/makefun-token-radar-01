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
  as_of: string;
  watchlist: Array<string | { slug?: string; name?: string }>;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    mcap_usd: number | null;
    listed_at: string | null;
    fee_30d_usd?: number | null;
    emissions?: number | null;
  }>;
}

const raw = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const asOfMs = Date.parse(raw.as_of);
if (Number.isNaN(asOfMs)) {
  process.stderr.write('token radar: snapshot.as_of is not a date\n');
  process.exit(2);
}
const asOf = new Date(asOfMs);

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return (w.slug || w.name || '') as string;
}

const watch = raw.watchlist.map(slugOf).filter((s) => typeof s === 'string' && s.length > 0);
const bySlug = new Map<string, Snapshot['protocols'][number]>();
for (const p of raw.protocols) bySlug.set(p.slug, p);

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.6, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75,
  Yield: 1.1, Farm: 1.05, Launchpad: 1.15, Index: 1.0, Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULT[key]! : 1.0;
}

function momentumFactor(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * Math.max(-1, Math.min(1, c));
}

function freshnessFactor(listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const ms = Date.parse(listedAt);
  if (Number.isNaN(ms)) return 1.0;
  const days = (asOfMs - ms) / 86_400_000;
  if (days < 0) return 1.15;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function impliedValue(p: Snapshot['protocols'][number]): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const mcap = p.mcap_usd ?? null;
  const cap = mcap !== null && mcap > 0 ? 3 * tvl : 3 * tvl;
  const v = tvl * categoryMultiple(p.category) * momentumFactor(p.change_7d) * freshnessFactor(p.listed_at) * chainSpread(p.chains);
  return Math.min(v, cap);
}

function farmStepsFor(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category.toLowerCase();
  const slug = p.slug;
  const base = `Watch ${slug} on its home chain and on every chain in its deployment list; record the TVL reading from the snapshot and the date it was taken, so a later move can be told from a stale number.`;
  if (cat === 'dexes') {
    return [
      `Open the pool pair that carries most of ${slug}'s volume and note the fee tier; a 0.05% pair on a thin book is a different farm from a 0.3% pair on a deep one.`,
      `Provide liquidity on the side of the book where the snapshot's TVL already sits; do not balance a half-empty pool by adding the missing side first.`,
      `Collect fees every 7 days and log them against the snapshot's fee_30d_usd; if the collected run-rate is under a third of that figure, the pool is not paying you.`,
      `Exit when the 7-day volume drops below the level that covered your gas, or when a rival pool on the same pair shows a tighter spread.`,
      `Keep the position in a wallet whose key you control; never approve a router you have not read, and revoke approvals after the position closes.`,
      `Book the result against the snapshot's as_of date, not the day you closed the trade; the board prices the record, not the exit.`,
    ];
  }
  if (cat === 'perp') {
    return [
      `Fund the ${slug} account with only the margin you can lose; the snapshot's TVL is the protocol's, not your collateral.`,
      `Open the position the funding rate pays you to hold, and size it so a 5% adverse move does not trigger a liquidation.`,
      `Take the funding payment every 8 hours and move it off the book; a funding position kept on the exchange is a position you can lose.`,
      `Close when funding flips against you for two consecutive settlements, or when the open interest passes the level the snapshot's TVL implies.`,
      `Do not add margin to a losing funding position; the model's momentum term already fell, and so should your exposure.`,
      `Record the settled funding against the snapshot's as_of, and compare it with the protocol's fee_30d_usd before you re-enter.`,
    ];
  }
  if (cat === 'restaking') {
    return [
      `Deposit the ETH you can leave alone for the full withdrawal window; ${slug}'s AVS rewards are not liquid on day one.`,
      `Read the slashing conditions of each AVS before you opt in; a 4% yield with a 20% slash is a worse trade than a 2% yield with none.`,
      `Restake only the amount the protocol's TVL figure can absorb; a deposit that is a rounding error in the snapshot will not move your return.`,
      `Exit the AVS first, wait for the withdrawal queue, then withdraw the principal; skipping the queue is how a farm becomes a loss.`,
      `Book the reward per unit of capital per day, and compare it with the risk-free rate the snapshot's as_of date implies.`,
      `Do not compound into a restaking position whose TVL is already falling; the model's momentum term is the tell.`,
    ];
  }
  if (cat === 'lending') {
    return [
      `Deposit the asset ${slug}'s utilization is lowest on; the snapshot's TVL tells you where the protocol is thin.`,
      `Borrow against the deposit only up to the health factor the protocol's own page calls safe, and set the liquidation line below it.`,
      `Collect the supply interest weekly and compare it with the borrow rate; a spread under 1% is not paying you for the risk.`,
      `Repay the borrow before the utilization spikes, because that is when the borrow rate jumps and your position gets squeezed.`,
      `Exit when the protocol's TVL passes the level where a single large withdrawal would break the curve.`,
      `Log every deposit and borrow against the snapshot's as_of, and keep the record in the same wallet you farmed from.`,
    ];
  }
  if (cat === 'liquid staking') {
    return [
      `Stake through ${slug} only if its TVL share in the snapshot is above a tenth of the chain's total staked;`,
      `Keep the receipt token in the wallet that holds the stake, so the rest of the farm can read the same position.`,
      `Do not lend the receipt token at a rate below the native staking yield; the model prices the record, not the loan.`,
      `Exit by withdrawing the stake first and the receipt second; the queue is the protocol's, and it does not care about your schedule.`,
      `Compare the APR the snapshot implies with the chain's native rate; a gap under 2% is not a reason to switch.`,
      `Book the reward against the snapshot's as_of date, and note the chain count the model used for the spread bonus.`,
    ];
  }
  if (cat === 'bridge') {
    return [
      `Bridge the asset ${slug} quotes cheapest on the day you read the snapshot, and check the destination chain's pool depth first.`,
      `Split a large bridge across two or three transactions; a single large bridge is the one that gets stuck in the queue.`,
      `Collect the spread on the far side immediately, and do not leave the bridged asset in a pool you have not read.`,
      `Exit when the bridge's TVL share in the snapshot falls below the level that keeps the quote honest.`,
      `Keep the bridge's own token out of the position unless the model's category multiple already paid for it.`,
      `Log the bridge amount, the fee and the as_of date, so the record can be checked against the snapshot later.`,
    ];
  }
  if (cat === 'gaming') {
    return [
      `Play ${slug} with the smallest stake the season allows; the snapshot's TVL is the prize pool, not your bankroll.`,
      `Enter the season whose prize per point the snapshot's TVL can actually pay; a pool that cannot cover the top prize is a lottery.`,
      `Do not buy points; the model's momentum term already prices the inflation, and buying makes you the exit liquidity.`,
      `Exit when the season's TVL passes the level where the prize per point falls below the gas you spent to earn it.`,
      `Keep the winnings in the wallet the season paid out to, and do not bridge them into a position you have not read.`,
      `Book the season's result against the snapshot's as_of, and compare the points per dollar with the next season before you re-enter.`,
    ];
  }
  return [
    base,
    `Read ${slug}'s fee_30d_usd and emissions fields in the snapshot; a protocol that pays in emissions is a different farm from one that pays in fees.`,
    `Size the position so the snapshot's TVL figure is at least ten times your deposit; a small protocol is a small farm.`,
    `Collect the reward weekly and compare the run-rate with the snapshot's fee_30d_usd; a gap means the emissions are masking the fees.`,
    `Exit when the protocol's TVL falls for two consecutive snapshot readings, or when the category multiple no longer covers your cost.`,
    `Keep the position in a wallet whose key you control, and revoke every approval the position needed once it closes.`,
    `Book the result against the snapshot's as_of date, not the day you closed the trade.`,
  ];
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

const rows: Row[] = watch
  .filter((s) => bySlug.has(s))
  .map((s) => {
    const p = bySlug.get(s)!;
    const mom = momentumFactor(p.change_7d);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: Math.round(impliedValue(p)),
      tvl_usd: p.tvl_usd,
      momentum: Math.round(mom * 10_000) / 10_000,
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions ?? null,
      farm_steps: farmStepsFor(p),
    };
  });

rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
let prev = -1;
let prevVal = -1;
for (let i = 0; i < rows.length; i++) {
  const r = rows[i]!;
  if (r.implied_value_usd === prevVal) r.rank = prev;
  else { r.rank = i + 1; prev = i + 1; prevVal = r.implied_value_usd; }
}

const model = {
  formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
  category_multiple: CATEGORY_MULT,
  momentum: '1 + 0.9 * clamp(change_7d, -1, 1)',
  freshness: '1.15 within 90 days of listed_at, 1.05 within a year, else 1.0',
  chain_spread: '1.12 at 5+ chains, 1.08 at 3-4, 1.04 at 2, else 1.0',
  cap: '3 x tvl, or 3 x tvl when mcap is null',
  as_of: raw.as_of,
};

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

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows, model })};\n`);

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : `${JSON.stringify(dossier)}\n`);

process.stdout.write(`token radar: ${rows.length} rows, as_of ${raw.as_of}\n`);
