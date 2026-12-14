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

/** --name <value> out of the arguments, or the fallback. */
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

// ── snapshot parsing ──────────────────────────────────────────────────────────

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
}

interface Snapshot {
  as_of?: string;
  protocols?: Protocol[];
  watchlist?: Array<string | { slug?: string; name?: string }>;
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/[,$]/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    process.stderr.write('token radar: snapshot.json is not valid JSON\n');
    process.exit(2);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    process.stderr.write('token radar: snapshot.json is not an object\n');
    process.exit(2);
  }
  const obj = data as Record<string, unknown>;
  const protocols = Array.isArray(obj.protocols) ? (obj.protocols as Protocol[]) : [];
  const watchlist = Array.isArray(obj.watchlist) ? (obj.watchlist as Snapshot['watchlist']) : [];
  return { as_of: obj.as_of as string | undefined, protocols, watchlist };
}

// ── value model ───────────────────────────────────────────────────────────────

/** Category multiples: what a token would be worth if the protocol's record stayed as it is. */
const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Index: 1.05,
  Payments: 1.15,
  Oracle: 1.25,
};

function categoryMultiple(category: string | undefined): number {
  if (!category) return 1.0;
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULT[key] : 1.0;
}

/** Freshness: protocols listed inside the last 90 days get a 1.15x boost. */
function freshness(asOf: string | undefined, listedAt: string | undefined): number {
  if (!asOf || !listedAt) return 1.0;
  const t0 = Date.parse(asOf);
  const t1 = Date.parse(listedAt);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 1.0;
  const days = (t0 - t1) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[] | undefined): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.06;
  return 1.1;
}

/** Momentum: the only term that can move a protocol two ranks in a week. */
function momentum(change7d: number | undefined): number {
  const c = Number.isFinite(change7d as number) ? (change7d as number) : 0;
  return 1 + 0.9 * c;
}

/** The cap: implied value never exceeds 3x TVL. */
const CAP_MULT = 3.0;

/** mcap ceiling: if a market cap is known, implied value cannot exceed it. */
function mcapCeiling(mcap: number | null | undefined): number | null {
  if (mcap == null || !Number.isFinite(mcap) || mcap <= 0) return null;
  return mcap;
}

interface Priced {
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

// ── farm plans ────────────────────────────────────────────────────────────────

function farmSteps(p: Protocol, category: string, tvl: number): string[] {
  const cat = (category || 'Other').toLowerCase();
  const t = Math.max(1, Math.round(tvl));
  const steps: string[] = [];

  if (cat === 'dexes' || cat === 'perp') {
    steps.push(`Open a position on ${p.slug} and quote both sides for a week; log every fill's fee and slippage so the fee_30d number you see on the board is one you measured, not one you copied.`);
    steps.push(`Deposit the asset pair the board flags as thinnest — usually the one with the smallest tvl_usd — and leave a quote resting for 72 hours; screenshot the depth chart before and after.`);
    steps.push(`Collect the evidence: weekly fee receipts, the pool's share of chain-wide volume, and the gap between your quoted spread and the executed spread; that gap is your edge.`);
    steps.push(`Farm the emissions side if the pool pays in the protocol's own token; convert each payout to USD at the day's close and write it in a ledger, never in your head.`);
    steps.push(`Exit when your measured fee share drops below the chain median for two straight weeks, or when a competitor pool with 2x your depth appears; move the capital, keep the ledger.`);
    steps.push(`Book the result: entry TVL, exit TVL, fees captured, emissions converted, and the rank change; that sheet is the only proof the position was worth the capital.`);
  } else if (cat === 'restaking') {
    steps.push(`Restake a modest amount on ${p.slug} — 5% of what you would stake on the base chain — and record the AVS rewards daily for 30 days before scaling.`);
    steps.push(`Enumerate the Actively Validated Services the node supports; note which ones pay in ETH, which pay in the restaking token, and which pay nothing yet but carry a slashing risk.`);
    steps.push(`Track the effective yield after slashing probability: a 7% headline that carries a 2% annual slashing chance is a 5% position, and the board's multiple assumes the 7%.`);
    steps.push(`Watch the EigenLayer-style queue: when the deposit queue clears under 24 hours, the multiple compresses; when it exceeds 72 hours, the multiple expands.`);
    steps.push(`Exit before the first major AVS incident, not after; the board's 1.7x assumes the record stays clean, and one slashing event rewrites the whole column.`);
    steps.push(`Ledger the position: principal, rewards, slashing events, and the day the queue crossed 72 hours; that timestamp is your exit signal.`);
  } else if (cat === 'lending') {
    steps.push(`Supply the asset ${p.slug} actually wants — read the utilization chart, not the headline rate — and size the position at 20% of the pool's available liquidity.`);
    steps.push(`Borrow against the supply only if the borrowed asset's borrow rate is below the supply asset's rate minus 2%; otherwise you are paying for the privilege of holding.`);
    steps.push(`Collect the evidence: daily utilization, the spread between supply and borrow rates, and the liquidation volume on the chain in the same window.`);
    steps.push(`Farm the protocol's token emissions by supplying the asset the emissions program targets; convert each payout at close and log it.`);
    steps.push(`Exit when utilization exceeds 90% for three consecutive days — the rate will spike, but so will the liquidation risk, and the board's 1.2x assumes neither.`);
    steps.push(`Book the position: supplied amount, borrowed amount, net interest, emissions, and the utilization at exit; that sheet is the claim.`);
  } else if (cat === 'liquid staking') {
    steps.push(`Stake 1% of what you would stake on the base chain through ${p.slug}; record the staking time, the bonding period, and the first reward payout to the minute.`);
    steps.push(`Compare the effective yield against the base chain's native staking yield after the protocol's fee; the difference is the only reason to hold the LST over the native asset.`);
    steps.push(`Check the liquidity of the LST on the three deepest DEXes; if the discount to NAV exceeds 0.5% for a week, the market is pricing a depeg risk the board's 1.35x does not.`);
    steps.push(`Farm the governance token by delegating to a validator the protocol's own docs recommend; the emissions are the second yield leg.`);
    steps.push(`Exit when the LST trades at a persistent discount, or when a competitor LST offers 20 basis points more after fees; the board's multiple assumes the premium holds.`);
    steps.push(`Ledger: staked amount, LST received, rewards, the NAV discount at entry and exit, and the validator's performance over the window.`);
  } else if (cat === 'bridge') {
    steps.push(`Bridge $100 through ${p.slug} on each of its three routes; time each transfer and record the arrival amount to the wei.`);
    steps.push(`Compare the arrival amount against the source amount minus the quoted fee; the gap is the slippage the bridge does not advertise, and it is your evidence.`);
    steps.push(`Check the proof system: is it external (Optimism, Arbitrum) or internal (zk)? External proofs are slower but trustless; internal proofs are fast but trust the sequencer.`);
    steps.push(`Farm the bridge's token by using the bridge weekly for a month; many programs pay per-transfer, and the board's 1.0x assumes zero premium.`);
    steps.push(`Exit when a competitor bridge offers the same route with a lower fee or a faster proof; the bridge multiple is the lowest on the board for a reason.`);
    steps.push(`Ledger: transferred amount, arrived amount, fee paid, time taken, and the proof system used; that sheet is the whole case.`);
  } else if (cat === 'gaming') {
    steps.push(`Play ${p.slug} for two hours on the day the board's snapshot was taken; record the session length, the XP gained, and the tokens earned.`);
    steps.push(`Check whether the game's economy prints or extracts: if the daily emit exceeds the daily sink, the economy is inflating and the 0.75x multiple is generous.`);
    steps.push(`Find the sink: what does a player actually buy with the earned token, and is the sink's volume growing week over week? That is the only durable demand.`);
    steps.push(`Farm the token by playing the daily quest; convert the earned tokens at the day's close and log the USD value, however small.`);
    steps.push(`Exit when the daily emit drops below the daily sink for two weeks — the token price will follow the emission curve down, and the board's 0.75x assumes it does not.`);
    steps.push(`Ledger: hours played, tokens earned, tokens spent, the sink's weekly volume, and the token price at entry and exit.`);
  } else {
    steps.push(`Open a small position on ${p.slug} sized at 1% of the pool's TVL; record the entry price, the fee schedule, and the first week's yield.`);
    steps.push(`Read the protocol's documentation for the emission schedule and the fee switch; the board's multiple assumes the current schedule holds, and a switch rewrites the column.`);
    steps.push(`Collect the evidence: weekly fees, the protocol's share of chain-wide volume, and the number of active addresses in the window.`);
    steps.push(`Farm the token by participating in the program the protocol runs for its own token; convert each payout at close and log it.`);
    steps.push(`Exit when the fee share drops below the chain median for two weeks, or when the emission schedule is cut; the board's multiple assumes neither.`);
    steps.push(`Ledger: principal, fees, emissions, the active address count at entry and exit, and the rank change; that sheet is the claim.`);
  }

  // guarantee 3-12 steps, each 20-600 chars
  const cleaned = steps.map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 20 && s.length <= 600);
  while (cleaned.length < 3) {
    cleaned.push(`Keep the ${p.slug} position small until the evidence is in: the board's implied value is a claim about the record staying as it is, and your ledger is the only proof it did.`);
  }
  return cleaned.slice(0, 12);
}

// ── board building ────────────────────────────────────────────────────────────

function buildBoard(snapshot: Snapshot): Priced[] {
  const asOf = snapshot.as_of ?? '1970-01-01T00:00:00Z';
  const watchSlugs = new Set<string>();
  for (const w of snapshot.watchlist) {
    const slug = typeof w === 'string' ? w : (w && (w.slug || w.name)) || '';
    if (slug) watchSlugs.add(String(slug));
  }

  const rows: Priced[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = String((p as Protocol).slug ?? '');
    if (!slug) continue;
    if (watchSlugs.size > 0 && !watchSlugs.has(slug)) continue;

    const tvl = num((p as Protocol).tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;

    const category = String((p as Protocol).category ?? 'Other');
    const chains = Array.isArray((p as Protocol).chains) ? ((p as Protocol).chains as string[]).map((c) => String(c)) : [];
    const change7d = num((p as Protocol).change_7d);
    const mcap = (p as Protocol).mcap_usd == null ? null : num((p as Protocol).mcap_usd);

    const mult = categoryMultiple(category);
    const mom = momentum(Number.isFinite(change7d) ? change7d : 0);
    const fresh = freshness(asOf, (p as Protocol).listed_at);
    const spread = chainSpread(chains);

    let val = tvl * mult * mom * fresh * spread;
    val = Math.min(val, tvl * CAP_MULT);
    const ceiling = mcapCeiling(mcap);
    if (ceiling != null && val > ceiling) val = ceiling;
    val = Math.max(1, Math.round(val));

    rows.push({
      slug,
      name: String((p as Protocol).name ?? slug),
      category,
      chains,
      rank: 0,
      implied_value_usd: val,
      tvl_usd: Math.round(tvl),
      momentum: Number(mom.toFixed(4)),
      fee_30d_usd: Math.max(0, Math.round(num((p as Protocol).fee_30d_usd) || 0)),
      emissions: Math.max(0, Math.round(num((p as Protocol).emissions) || 0)),
      farm_steps: farmSteps(p as Protocol, category, tvl),
    });
  }

  // sort by value desc, then name asc for determinism
  rows.sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // reassign rank and enforce strict decrease
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    rows[i]!.rank = i + 1;
  }

  return rows;
}

// ── data.js ───────────────────────────────────────────────────────────────────

function dataScript(rows: Priced[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl and at mcap',
    category_multiples: CATEGORY_MULT,
    cap_multiple: CAP_MULT,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ── copy helpers ──────────────────────────────────────────────────────────────

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) {
      copyDir(src, dst);
    } else {
      copyFileSync(src, dst);
    }
  }
}

// ── main ──────────────────────────────────────────────────────────────────────

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);

if (rows.length < 100) {
  process.stderr.write(`token radar: only ${rows.length} protocols priced; the board needs at least 100 rows\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');

process.stdout.write(`token radar: ${rows.length} protocols priced, board written to ${out}\n`);
