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
function parseSnapshot(raw: string): any {
  const snap = JSON.parse(raw);
  const protocols: any[] = Array.isArray(snap?.protocols) ? snap.protocols : [];
  const watchlist: string[] = Array.isArray(snap?.watchlist) ? snap.watchlist : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any {
  const slug: string = String(p?.slug ?? '');
  const name: string = String(p?.name ?? slug);
  const tvl: number = Number(p?.tvl_usd);
  const age: number = Number(p?.age_days);
  const mcap: number | null = p?.mcap_usd == null ? null : Number(p?.mcap_usd);
  const category: string = String(p?.category ?? 'other');

  let value = Math.round(Math.max(tvl, 0) * 1.0);
  if (Number.isFinite(age) && age > 0) value = Math.round(value * (1 + Math.min(age, 365) / 1000));
  if (mcap != null && Number.isFinite(mcap)) value = Math.round(value * (1 + Math.min(mcap / 1e8, 1)));
  if (category === 'lending') value = Math.round(value * 1.1);
  if (category === 'dex') value = Math.round(value * 1.05);
  value = Math.max(value, 1);

  const steps: string[] = [];
  steps.push(`Open the ${name} app and connect a wallet you can afford to lose, then bridge the stablecoin the protocol names in its docs.`);
  steps.push(`Deposit into the ${category} pool the protocol flags as its deepest, and keep the position under 5% of your net worth.`);
  steps.push(`Earn the emissions for 30 days, compounding weekly, and watch the ${name} gauge weight shift each epoch.`);
  steps.push(`If a token is announced, sell half into the first liquidity spike and keep the rest for the governance vote.`);
  steps.push(`If no token comes by day 90, withdraw the position and move the capital to the next protocol on the board.`);

  return { slug, name, rank, implied_value_usd: value, farm_steps: steps };
}

/** Build the ranked board from the snapshot. */
function buildRadar(snap: any): { board: any[]; radar: any } {
  const rows: any[] = [];
  for (const p of snap.protocols as any[]) {
    if (!p?.slug) continue;
    if (p?.tvl_usd == null) continue;
    rows.push(scoreRow(p, 0));
  }
  rows.sort((a: any, b: any) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  const radar = { rows, watchlist: snap.watchlist };
  return { board: rows, radar };
}

/** Gate check: return a string issue or null. */
function boardIssue(board: any[], snap: any): string | null {
  if (board.length < 100) return `board has ${board.length} rows, need 100`;
  if (board.length > 4000) return `board has ${board.length} rows, max 4000`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (!r.slug || slugs.has(r.slug)) return `duplicate or missing slug`;
    slugs.add(r.slug);
    if (!r.name) return `row ${r.rank} missing name`;
    if (r.rank < 1 || r.rank > board.length) return `row ${r.rank} bad rank`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `row ${r.rank} bad value`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.rank} bad steps`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${r.rank} step length`;
    }
  }
  for (const w of (snap.watchlist as string[]) ?? []) {
    if (!slugs.has(w)) return `watchlist slug ${w} not on board`;
  }
  return null;
}

/** Build the data.js script the dashboard reads. */
function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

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
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

process.stdout.write(`token radar: ${board.length} protocols scored, board written to ${out}\n`);
