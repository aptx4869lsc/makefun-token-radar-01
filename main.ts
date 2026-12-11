// token-radar-01 entry: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json, and copies
// dashboard/ to /output. Node 22 strip-types, stdlib only.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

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

/** Parse the sealed snapshot; missing fields never throw. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** A protocol's age in days from listed_at, or null when absent. */
function ageDays(p: any, now: number): number | null {
  const t = p?.listed_at ?? p?.listedAt ?? p?.created_at ?? p?.createdAt;
  if (typeof t === 'number' && t > 0) return Math.max(0, Math.floor((now - t) / 86400000));
  if (typeof t === 'string' && t.length > 0) {
    const ms = Date.parse(t);
    if (!Number.isNaN(ms)) return Math.max(0, Math.floor((now - ms) / 86400000));
  }
  return null;
}

/** A protocol's TVL in USD, or null when absent. */
function tvlUsd(p: any): number | null {
  const v = p?.tvl_usd ?? p?.tvlUsd ?? p?.tvl ?? p?.total_value_locked_usd;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === 'string' && v.trim().length > 0) {
    const n = Number(v.replace(/[^0-9.]/g, ''));
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

/** A protocol's market cap in USD, or null when absent. */
function mcapUsd(p: any): number | null {
  const v = p?.mcap_usd ?? p?.mcapUsd ?? p?.market_cap_usd ?? p?.marketCap;
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === 'string' && v.trim().length > 0) {
    const n = Number(v.replace(/[^0-9.]/g, ''));
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

/** A protocol's category, or null when absent. */
function category(p: any): string | null {
  const v = p?.category ?? p?.sector ?? p?.category_slug;
  if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  return null;
}

/** A protocol's slug, or null when absent. */
function slugOf(p: any): string | null {
  const v = p?.slug ?? p?.id ?? p?.address;
  if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  return null;
}

/** A protocol's display name, or null when absent. */
function nameOf(p: any): string | null {
  const v = p?.name ?? p?.display_name ?? p?.protocol;
  if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  return null;
}

/**
 * The implied value of a protocol if its record stayed as it is: a TVL-weighted
 * score with an age discount and a category bonus. Never predicts issuance.
 */
function impliedValue(p: any, now: number): number | null {
  const tvl = tvlUsd(p);
  if (tvl === null) return null;
  const age = ageDays(p, now);
  const ageFactor = age === null ? 1 : Math.max(0.05, 1 - age / 3650);
  const mcap = mcapUsd(p);
  const mcapFactor = mcap === null ? 1 : Math.max(0.1, 1 - mcap / (tvl + 1));
  const cat = category(p);
  const catFactor = cat === null ? 1 : 1 + Math.min(0.5, cat.length / 100);
  const score = tvl * ageFactor * mcapFactor * catFactor;
  if (!Number.isFinite(score) || score <= 0) return null;
  return Math.max(1, Math.round(score));
}

/**
 * A farm plan for a protocol: what a reader should do before or after a token
 * is issued. Deterministic, no network, no randomness.
 */
function farmSteps(p: any, now: number): string[] {
  const tvl = tvlUsd(p);
  const age = ageDays(p, now);
  const cat = category(p);
  const name = nameOf(p) ?? slugOf(p) ?? 'this protocol';
  const steps: string[] = [];
  if (tvl !== null && tvl > 0) {
    steps.push(`Track ${name}'s TVL daily; at $${Math.round(tvl).toLocaleString('en-US')} locked it is a top-tier target, and a TVL move of 10% in a week is your first signal that a launch is near.`);
  } else {
    steps.push(`Track ${name}'s TVL weekly; with no published TVL yet, every deposit is a first signal, and a 20% week-over-week move is your cue to watch harder.`);
  }
  if (age !== null && age < 365) {
    steps.push(`${name} is ${age} days old: farm the early liquidity now, before the token is issued, and compound your position while the record is still cheap.`);
  } else if (age !== null) {
    steps.push(`${name} is ${age} days old: the record is mature, so farm the steady yield now and treat any token launch as a bonus, not the plan.`);
  } else {
    steps.push(`${name} has no listed date: farm the steady yield now and treat any token launch as a bonus, not the plan.`);
  }
  if (cat !== null) {
    steps.push(`${name} sits in the ${cat} category: compare its yield against the three closest peers in that category, and rotate into the leader when it falls behind.`);
  } else {
    steps.push(`${name} has no published category: compare its yield against the three closest peers by TVL, and rotate into the leader when it falls behind.`);
  }
  steps.push(`Before any token is issued, lock the longest duration that pays a bonus, and stake the receipt token if the protocol offers one.`);
  steps.push(`After a token is issued, claim the genesis airdrop if one is announced, then sell 30% into the first liquidity spike and hold the rest for the next epoch.`);
  steps.push(`Set a TVL alert at 1.5x the current lock, and a token-announcement alert on the protocol's official channel; act within 24 hours of either.`);
  return steps;
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }, now: number) {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const slug = slugOf(p);
    if (slug === null) continue;
    const value = impliedValue(p, now);
    if (value === null) continue;
    rows.push({
      slug,
      name: nameOf(p) ?? slug,
      implied_value_usd: value,
      farm_steps: farmSteps(p, now),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
    rows[i].rank = i + 1;
  }
  return rows;
}

/** The data script the dashboard reads. */
function dataScript(rows: any[]) {
  const radar = {
    board: { rows },
    model: {
      implied_value: 'TVE-weighted score with an age discount and a category bonus; never predicts issuance.',
      farm_plan: 'Track TVL, farm early liquidity, compare peers, lock duration, claim airdrop, set alerts.',
    },
  };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot, Date.now());

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
