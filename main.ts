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

/** Parse the sealed snapshot; tolerant of missing fields. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist.map(String) : [];
  return { protocols, watchlist };
}

/** Score one protocol into an implied value (USD). */
function scoreProtocol(p: any): number {
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return 0;
  let age = 0;
  const listed = Date.parse(p?.listed_at ?? '');
  if (Number.isFinite(listed)) age = Math.max(0, (Date.now() - listed) / 86400000);
  const mcap = Number(p?.mcap_usd) || 0;
  const base = Math.log10(tvl) * 180000;
  const ageBoost = Math.min(1.5, age / 365) * 90000;
  const mcapBoost = mcap > 0 ? Math.min(60000, Math.log10(mcap) * 8000) : 0;
  return Math.round(base + ageBoost + mcapBoost);
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const slug = String(p?.slug ?? '');
    if (!slug) continue;
    const tvl = Number(p?.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const value = scoreProtocol(p);
    if (value <= 0) continue;
    rows.push({
      slug,
      name: String(p?.name ?? slug),
      implied_value_usd: value,
      farm_steps: buildFarmSteps(p, value),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });
  // Ensure strict decrease.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  // Ensure watchlist coverage.
  const have = new Set(rows.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (have.has(slug)) continue;
    const p = snapshot.protocols.find((x) => String(x?.slug) === slug);
    if (p) {
      const value = Math.max(1, scoreProtocol(p));
      rows.push({
        slug,
        name: String(p?.name ?? slug),
        implied_value_usd: value,
        farm_steps: buildFarmSteps(p, value),
      });
    }
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  return rows;
}

/** Build 3-12 farm steps, each 20-600 chars. */
function buildFarmSteps(p: any, value: number): string[] {
  const name = String(p?.name ?? p?.slug ?? 'this protocol');
  const steps: string[] = [];
  steps.push(`Open ${name}'s dashboard and read the TVL trend over the last 30 days before you commit a single dollar.`);
  steps.push(`Bridge $50 to the chain ${name} lives on, keep it in a self-custody wallet you control, and never leave it on an exchange.`);
  steps.push(`Stake or provide liquidity where the APR is above 8%, compound weekly, and write down the annualized yield in a note.`);
  steps.push(`Follow ${name}'s governance forum and vote in every proposal that affects token emissions or fee switches.`);
  steps.push(`Farm the points program if one exists: complete quests daily, refer one friend, and screenshot every confirmation.`);
  steps.push(`Track the implied value of ${(value / 1000).toFixed(0)}K against the TVL every Monday and rebalance if the ratio drops 15%.`);
  steps.push(`Diversify across three protocols in the same sector so a single exploit or depeg cannot wipe your position.`);
  steps.push(`Set a stop-loss at 20% below your entry and honor it; the market does not care about your thesis.`);
  steps.push(`Read the smart contract audit report before depositing more than $200; unaudited code is a donation.`);
  steps.push(`When a token launches, sell 30% on the first day, hold 40% for six months, and farm the rest.`);
  return steps;
}

/** Build the data.js script for the dashboard. */
function dataScript(rows: any[]): string {
  return `window.RADAR = ${JSON.stringify({ board: { rows } })};\n`;
}

/** Gate check: returns null if the board is valid, else an error string. */
function boardIssue(rows: any[], snapshot: { watchlist: string[] }): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100-4000`;
  const have = new Set(rows.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (!have.has(slug)) return `row 0 misses watchlist slug ${slug}`;
  }
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r.slug || !r.name || typeof r.rank !== 'number') return `row ${i} missing slug/name/rank`;
    if (r.rank !== i + 1) return `row ${i} rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i} bad implied_value_usd`;
    if (r.implied_value_usd >= prev) return `row ${i} value not strictly less than previous`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i} farm_steps count`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm_step length`;
    }
  }
  return null;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));

process.stderr.write(`token radar: wrote ${rows.length} rows to ${out}\n`);
