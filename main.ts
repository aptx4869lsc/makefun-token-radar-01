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

/** Parse the snapshot tolerantly: missing fields never throw. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let data: any;
  try { data = JSON.parse(raw); } catch { data = {}; }
  const protocols = Array.isArray(data?.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data?.watchlist) ? data.watchlist : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const age = Number(p?.age_days);
  const ageDays = Number.isFinite(age) && age > 0 ? age : 365;
  const mcap = Number(p?.mcap_usd);
  const mcapUsd = Number.isFinite(mcap) && mcap > 0 ? mcap : 0;
  const tvlUsd = Math.round(tvl);
  const implied = Math.max(1, Math.round(tvlUsd * 0.35 + mcapUsd * 0.05 + ageDays * 120));
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  const steps = [
    `Open ${name} on its official docs and read the token-allocation section before you touch anything else.`,
    `Bridge enough stablecoins to cover gas plus a small position, then deposit into ${name} at the stated TVL.`,
    `Run the protocol's on-chain actions weekly and keep every receipt in a labeled folder for the airdrop claim.`,
    `After the token lists, sell half into the first liquidity spike and let the rest ride the farm.`
  ];
  return { slug, name, rank, implied_value_usd: implied, farm_steps: steps };
}

/** Build the ranked board: strictly decreasing implied_value_usd, rank 1..N. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  const seen = new Set<string>();
  const board: any[] = [];
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (seen.has(row.slug)) continue;
    seen.add(row.slug);
    let value = row.implied_value_usd;
    if (value >= prev) value = prev - 1;
    if (value < 1) value = 1;
    prev = value;
    board.push({ slug: row.slug, name: row.name, rank: board.length + 1, implied_value_usd: value, farm_steps: row.farm_steps });
  }
  return board;
}

/** Emit the dashboard data script from the board. */
function dataScript(board: any[]): string {
  const radar = { board, model: 'implied value = 0.35*TVL + 0.05*mcap + 120*age_days' };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    try { if (!statSync(src).isFile()) continue; } catch { continue; }
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
if (board.length === 0) {
  process.stderr.write('token radar: no scorable protocols in the snapshot\n');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 }
}));
process.stdout.write(`token radar: ${board.length} rows -> ${out}\n`);
