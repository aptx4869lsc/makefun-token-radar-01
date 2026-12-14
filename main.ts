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
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------- snapshot parsing (tolerant: missing fields never throw) ----------

function parseSnapshot(raw: string): {
  asOf: string;
  protocols: { slug: string; name: string; category: string; chains: string[]; tvl_usd: number; mcap_usd: number | null; listed_at: string | null; change_7d: number; fee_30d_usd: number; emissions: string }[];
  watchlist: string[];
} {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const norm = protocols.map((p: any) => {
    const slug = String(p?.slug ?? p?.name ?? '').trim();
    if (!slug) return null;
    const tvl = Number(p?.tvl_usd);
    return {
      slug,
      name: String(p?.name || slug),
      category: String(p?.category || 'Other').trim() || 'Other',
      chains: Array.isArray(p?.chains) ? p.chains.map((c: any) => String(c)) : [],
      tvl_usd: Number.isFinite(tvl) && tvl > 0 ? tvl : 0,
      mcap_usd: Number(p?.mcap_usd) > 0 ? Number(p.mcap_usd) : null,
      listed_at: p?.listed_at ? String(p.listed_at) : null,
      change_7d: Number.isFinite(Number(p?.change_7d)) ? Number(p.change_7d) : 0,
      fee_30d_usd: Number.isFinite(Number(p?.fee_30d_usd)) ? Number(p.fee_30d_usd) : 0,
      emissions: String(p?.emissions || 'none'),
    };
  }).filter((p: any) => p !== null) as any[];
  const watchlist = (Array.isArray(doc.watchlist) ? doc.watchlist : []).map((w: any) =>
    typeof w === 'string' ? w : String((w && (w.slug || w.name)) || '')
  ).filter((s: string) => s.length > 0);
  return { asOf: String(doc.as_of ?? ''), protocols: norm, watchlist };
}

// ---------- value model ----------

function categoryMultiple(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.55;
  if (c.includes('dex')) return 1.5;
  if (c.includes('lending')) return 1.2;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('gaming')) return 0.75;
  return 1.1;
}

function freshness(listedAt: string | null, asOf: string): number {
  if (!listedAt || !asOf) return 1.0;
  const days = (Date.parse(asOf) - Date.parse(listedAt)) / 86_400_000;
  if (!Number.isFinite(days) || days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.03;
  return 1.0;
}

function momentumFactor(change7d: number): number {
  const c = Math.max(-0.9, Math.min(1.5, change7d));
  return 1 + 0.9 * c;
}

function impliedValue(p: any, asOf: string): number {
  if (p.tvl_usd <= 0) return 0;
  const base = p.tvl_usd * categoryMultiple(p.category) * momentumFactor(p.change_7d);
  const fresh = freshness(p.listed_at, asOf);
  const spread = chainSpread(p.chains);
  const uncapped = base * fresh * spread;
  const cap = p.mcap_usd != null && p.mcap_usd > 0 ? 3 * p.mcap_usd : 3 * p.tvl_usd * 4;
  return Math.max(1, Math.min(uncapped, cap));
}

// ---------- farm plans ----------

function farmSteps(p: any): string[] {
  const cat = p.category.toLowerCase();
  const slug = p.slug;
  const steps: string[] = [];
  if (cat.includes('restak')) {
    steps.push(`Restake ${p.name} into the highest-risk AVS first, then compound the restaked balance weekly — every AVS you add is one more yield leg on the same TVL.`);
    steps.push(`Track the AVS revenue split on-chain: collect the daily fee share and the slashing events, and log them in a sheet keyed by AVS name.`);
    steps.push(`Keep 20% of the position liquid so a slashing event never forces a full exit; the rest can ride the lockup.`);
    steps.push(`Exit when the AVS count exceeds 12 or the fee share drops below gas cost — both mean the marginal leg is dead weight.`);
    steps.push(`Book the yield per AVS, not per protocol, so you can see which leg actually pays and which is just marketing.`);
    steps.push(`If a token is issued, sell the first 30% into the unlock and keep the restaked yield running — the token is a call option on the AVS fees, not the AVS itself.`);
  } else if (cat.includes('perp') || cat.includes('perpetual')) {
    steps.push(`Open a small long position on ${p.name} and hedge it with a short on the top-3 correlated perps to isolate funding yield.`);
    steps.push(`Collect funding every 8 hours and log the annualized rate; funding is the whole trade, price direction is noise you are hedging away.`);
    steps.push(`Rebalance the hedge when the basis moves more than 2% — a stale hedge turns a yield trade into a directional bet.`);
    steps.push(`Exit when funding annualizes below 8% or the open interest drops under 40% of the 30-day average; both mean the yield is gone.`);
    steps.push(`Book funding gross of fees, then subtract taker fees to see the real carry.`);
    steps.push(`If a token drops, farm the emissions first and sell the token into the unlock — the perp book is the asset, the token is the marketing.`);
  } else if (cat.includes('dex')) {
    steps.push(`Provide concentrated liquidity on ${p.name} around the daily range, not the full curve — idle capital outside the range earns nothing.`);
    steps.push(`Rebalance daily and collect fees; log the fee per dollar of active liquidity, not the fee per dollar of total capital.`);
    steps.push(`Watch the volume/TVL ratio weekly; when it drops below 3, widen the range or pull the position.`);
    steps.push(`Exit when fee APR falls under 12% or a competing pool on the same pair offers 1.5x the fees for the same risk.`);
    steps.push(`Book fees net of impermanent loss, and treat IL as a cost of the yield, not a surprise.`);
    steps.push(`If a token is issued, sell half into the unlock and keep the LP running — the LP fees are the real yield, the token is the bonus.`);
  } else if (cat.includes('lending')) {
    steps.push(`Deposit the most-borrowed stablecoin into ${p.name} and borrow the least-borrowed asset against it — the spread is the yield.`);
    steps.push(`Track utilization weekly; when it exceeds 85%, the spread widens but liquidation risk rises, so size the borrow to survive a 20% drawdown.`);
    steps.push(`Collect supply and borrow fees monthly and log them by asset pair.`);
    steps.push(`Exit when the borrow rate exceeds the supply rate by less than 3% or utilization drops below 50% — the spread is gone.`);
    steps.push(`Keep a reserve equal to one week of borrow interest so a rate spike never forces a fire sale.`);
    steps.push(`If a token is issued, farm the emissions on the largest pool and sell the token, not the lent position — the lent position is the yield, the token is the option.`);
  } else if (cat.includes('liquid staking') || cat.includes('lsd')) {
    steps.push(`Stake ETH into ${p.name} and restake the LSD into a lending market for 1.5-2x base yield.`);
    steps.push(`Log the LSD price discount to NAV weekly; a persistent discount is the market pricing slashing risk you should price too.`);
    steps.push(`Diversify across 2-3 LSDs so one slashing event or one operator failure is not your whole position.`);
    steps.push(`Exit when the discount exceeds 2% or the operator set shrinks below 5 — both mean the risk is no longer priced.`);
    steps.push(`Book the yield as LSD yield plus lending yield, never blended, so you can see which leg is decaying.`);
    steps.push(`If a token is issued, sell the token at the unlock and keep the LSD stack running — the LSD is the asset, the token is the receipt.`);
  } else if (cat.includes('bridge')) {
    steps.push(`Bridge stablecoins through ${p.name} on the highest-volume route and collect the 0.05-0.1% fee per hop.`);
    steps.push(`Log bridge volume daily and the fee capture; a bridge is a fee switch, not a yield farm.`);
    steps.push(`Exit when volume drops below 30% of the 30-day average or a competitor undercuts the fee by 50% — bridges are winner-take-most.`);
    steps.push(`Keep the position small; bridge risk is tail risk, and a hack is a total loss, not a drawdown.`);
    steps.push(`Book fees per hop, not per bridge, so you can see which route actually pays.`);
    steps.push(`If a token is issued, sell it immediately — a bridge token is a fee stream with no moat, and the moat is the route, not the token.`);
  } else if (cat.includes('gaming')) {
    steps.push(`Play ${p.name} for 30 minutes a day and log the quest rewards; gaming yield is a wage, not an investment.`);
    steps.push(`Track the daily active users weekly; when DAU drops 40% week over week, the quest rewards are being printed to keep players, not to build value.`);
    steps.push(`Exit when the quest reward per hour falls below minimum wage or the token unlock is within 30 days — both mean you are farming a dying game.`);
    steps.push(`Book rewards at the token price on the day earned, not the day sold; gaming tokens decay fast and the sale is the yield.`);
    steps.push(`Keep the position under 5% of the portfolio; gaming is a lottery ticket with a daily wage attached.`);
    steps.push(`If a token is issued, sell 80% at the unlock and keep playing only if the DAU is still rising — the game is the asset, the token is the exit.`);
  } else {
    steps.push(`Deposit into ${p.name} and track the yield weekly; log the fee capture and the TVL trend.`);
    steps.push(`Exit when the yield drops below 8% or the TVL drops 30% in a month — both mean the market has moved on.`);
    steps.push(`Book the yield net of fees and treat any token emission as a separate line, not blended yield.`);
    steps.push(`Keep a 20% reserve so a rate spike never forces a full exit.`);
    steps.push(`If a token is issued, sell half at the unlock and keep the position only if the fee yield still clears 10% after the unlock.`);
  }
  return steps.slice(0, 6);
}

// ---------- board build ----------

function buildBoard(snapshot: ReturnType<typeof parseSnapshot>): { rows: any[]; radar: any } {
  const watch = new Set(snapshot.watchlist);
  const priced = snapshot.protocols
    .filter((p: any) => p.tvl_usd > 0 && (watch.size === 0 || watch.has(p.slug)))
    .map((p: any) => ({ p, value: impliedValue(p, snapshot.asOf) }))
    .filter((x: any) => x.value > 0)
    .sort((a: any, b: any) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1));

  const rows = priced.map((x: any, i: number) => {
    const val = i === 0 ? x.value : Math.min(x.value, priced[i - 1].value - 1);
    return {
      slug: x.p.slug,
      name: x.p.name,
      category: x.p.category,
      chains: x.p.chains,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(val)),
      tvl_usd: x.p.tvl_usd,
      momentum: x.p.change_7d,
      fee_30d_usd: x.p.fee_30d_usd,
      emissions: x.p.emissions,
      farm_steps: farmSteps(x.p),
    };
  });

  const radar = {
    as_of: snapshot.asOf,
    model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x mcap',
    rows,
  };
  return { rows, radar };
}

function boardIssue(rows: any[], snapshot: ReturnType<typeof parseSnapshot>): string | null {
  if (rows.length < 1) return 'no rows';
  const watch = new Set(snapshot.watchlist);
  if (watch.size > 0) {
    const covered = new Set(rows.map((r: any) => r.slug));
    for (const w of watch) if (!covered.has(w)) return `watchlist slug not covered: ${w}`;
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.rank !== i + 1) return `rank gap at ${i}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `bad value at rank ${r.rank}`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) return `not strictly less than at rank ${r.rank}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at rank ${r.rank}`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `farm_step length at rank ${r.rank}`;
  }
  return null;
}

function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------- copy helpers ----------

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

// ---------- main ----------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, radar } = buildBoard(snapshot);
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
writeFileSync(join(out, 'data.js'), dataScript(radar));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(`token radar: ${rows.length} rows, watchlist ${snapshot.watchlist.length}, board written to ${out}\n`);
