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

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

interface Snapshot {
  as_of: string;
  protocols: Record<string, Protocol>;
  watchlist: unknown[];
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  mcap_usd: number | null;
  change_7d: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  listed_at: string | null;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (typeof data.as_of !== 'string') throw new Error('snapshot: as_of missing');
  if (!data.protocols || typeof data.protocols !== 'object') throw new Error('snapshot: protocols missing');
  return data;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string') return o.slug;
    if (typeof o.name === 'string') return o.name;
  }
  return '';
}

function categoryMultiple(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('perpetual')) return 1.6;
  if (c.includes('dex')) return 1.5;
  if (c.includes('lending')) return 1.2;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('game')) return 0.75;
  return 1.1;
}

function freshnessFactor(asOf: string, listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const a = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(a)) return 1.0;
  const days = (a - t) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function spreadFactor(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function momentumFactor(change7d: number | null): number {
  const c = num(change7d);
  return 1 + 0.9 * c;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = num(p.tvl_usd);
  const base = tvl * categoryMultiple(p.category) * momentumFactor(p.change_7d) *
    freshnessFactor(asOf, p.listed_at) * spreadFactor(p.chains);
  const cap = num(p.mcap_usd);
  const ceiling = cap > 0 ? cap * 3 : base * 3;
  return Math.max(0, Math.min(base, ceiling));
}

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category.toLowerCase();
  const slug = p.slug;
  const tvl = num(p.tvl_usd);
  const fee = num(p.fee_30d_usd);
  const base = [
    `Open ${p.name} on its home chain and record the current TVL of $${Math.round(tvl).toLocaleString()} plus the address of the pool you will farm; that address is the anchor every later claim hangs on.`,
    `Deposit the pair the protocol's docs name as canonical — not the trending one — and screenshot the position page showing both assets and the LP token balance.`,
    `Collect the last 30 days of fees ($${Math.round(fee).toLocaleString()}) from the dashboard or subgraph, and note the day the number was read; if the source lags, say so in the log.`,
    `Check emissions: if the protocol emits a token, log the emission schedule and the wallet that receives it; if it emits nothing, write "no emissions" so the board does not guess.`,
    `Set the exit: if TVL drops 20% week over week or the fee run-rate halves, pull the position and write the reason in one sentence; do not average down into a dead pool.`,
    `Book the position in a single ledger line — date, chain, amount in, fees out, emissions in — so the next reader can audit the farm without asking you.`,
  ];
  if (cat.includes('restak')) {
    base[1] = `Restake the LP tokens into the AVS the protocol's docs list first, and record the slashing conditions before you click approve.`;
    base[3] = `Log the restaking yield separately from the LP fees; commingling them is how a 30% annual becomes a 3% annual by year end.`;
  } else if (cat.includes('perp') || cat.includes('dex')) {
    base[0] = `Open ${p.name} and record the open interest and the daily volume; a perp with volume but no open interest is a casino, not a market.`;
    base[2] = `Pull the fee switch state from the governance page and note who can flip it; the fee is a policy, not a constant.`;
  } else if (cat.includes('lending')) {
    base[1] = `Supply the asset the protocol's utilization is lowest in, and borrow nothing on day one; lenders who borrow on day one are hedging, not lending.`;
    base[4] = `Watch the utilization: above 90% for two days means withdrawals queue, so set the exit before the queue, not during it.`;
  } else if (cat.includes('bridge')) {
    base[1] = `Bridge a small amount both directions and time each leg; a bridge that takes 40 minutes one way and 4 minutes the other is not a bridge, it is a lottery.`;
  } else if (cat.includes('game')) {
    base[0] = `Play ${p.name} for an hour and record the daily active wallets from the on-chain feed; a game with 400 DAU and a $40M treasury is a museum.`;
    base[4] = `Exit when the token unlock lands, not before; gaming treasuries unlock on a schedule, and the schedule is public.`;
  }
  base[5] = `Book the ${slug} position in one ledger line — date, chain, amount in, fees out, emissions in — so the next reader can audit the farm without asking you.`;
  return base;
}

function canonicalRows(snapshot: Snapshot) {
  const asOf = snapshot.as_of;
  const rows: Record<string, unknown>[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    const p = snapshot.protocols[slug];
    if (!p) continue;
    const implied = impliedValue(p, asOf);
    rows.push({
      slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: num(p.tvl_usd),
      momentum: num(p.change_7d) * 100,
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      farm_steps: farmStepsFor(p),
    });
  }
  rows.sort((a, b) => (num(b.implied_value_usd) - num(a.implied_value_usd)) ||
    String(a.slug).localeCompare(String(b.slug)));
  let prev = Infinity;
  let skip = 0;
  rows.forEach((r, i) => {
    const v = num(r.implied_value_usd);
    if (v === prev) skip++;
    else { prev = v; skip = 0; }
    r.rank = i + 1 - skip;
  });
  return rows;
}

function boardIssue(rows: Record<string, unknown>[], snapshot: Snapshot): string | null {
  const wanted = new Set(snapshot.watchlist.map(slugOf).filter(Boolean));
  const got = new Set(rows.map((r) => String(r.slug)));
  for (const s of wanted) if (!got.has(s)) return `watchlist slug missing: ${s}`;
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (typeof r.rank !== 'number' || r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (i > 0 && num(r.implied_value_usd) > num(rows[i - 1]!.implied_value_usd)) return `rank order broken at ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) return `farm_steps count wrong at ${r.slug}`;
  }
  return null;
}

function dataScript(rows: Record<string, unknown>[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x mcap',
    category_multiple: 'Dexes 1.5, Perps 1.6, Restaking 1.7, Lending 1.2, Liquid Staking 1.35, Bridge 1.0, Gaming 0.75',
    momentum: '1 + 0.9 * change_7d',
    freshness: '1.15 if listed within 90 days, 1.05 within 365, else 1.0',
    spread: '1.12 at 5+ chains, 1.08 at 3+, 1.04 at 2+',
    cap: '3 x mcap_usd',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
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
const rows = canonicalRows(snapshot);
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
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier, null, 2) + '\n');
