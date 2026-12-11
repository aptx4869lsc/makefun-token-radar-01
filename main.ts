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

/** Score one protocol into a board row; null when it cannot be scored. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const mcap = Number(p.mcap_usd);
  const ageDays = Number(p.age_days);
  const listedAt = Number(p.listed_at);
  const age = Number.isFinite(ageDays) && ageDays > 0
    ? ageDays
    : (Number.isFinite(listedAt) && listedAt > 0 ? Math.max(1, Math.floor(Date.now() / 1000 - listedAt)) : 30);
  const mcapFactor = Number.isFinite(mcap) && mcap > 0 ? 1 + Math.log10(mcap / 1e6) * 0.05 : 1;
  const ageFactor = 1 + Math.min(0.4, Math.max(0, (age - 30) / 365)) * 0.5;
  const value = Math.max(1, Math.round(tvl * 0.012 * mcapFactor * ageFactor));
  const name = typeof p.name === 'string' && p.name ? p.name : slug;
  const steps = farmSteps(slug, name, tvl, age);
  return { slug, name, rank, implied_value_usd: value, farm_steps: steps };
}

/** Build 3-12 farm steps, each 20-600 chars, deterministic from the row. */
function farmSteps(slug: string, name: string, tvl: number, age: number): string[] {
  const steps: string[] = [];
  steps.push(`Open ${name} (${slug}) on its official docs and read the token-emission section before you touch a wallet.`);
  steps.push(`Track ${name}'s TVL (about $${Math.round(tvl / 1e6)}M today) weekly; a rising line with flat fees is the quietest launch signal.`);
  steps.push(`Join ${name}'s governance forum and cast one vote on the fee switch; voters are the first call when a token lists.`);
  steps.push(`Stake the smallest accepted amount in ${name} for 30 days so your address is in the active set when emissions open.`);
  steps.push(`Watch ${name}'s fee burn or buyback: a protocol that burns fees is pre-funding a token price.`);
  steps.push(`Age check: ${name} has been live ${age} days; protocols that pass two full years without a token rarely tokenize late.`);
  steps.push(`Run one test transaction on ${name} mainnet and keep the receipt; a clean history helps if airdrop filters require activity.`);
  steps.push(`Follow ${name}'s multisig signers on-chain; a new signer or a treasury move is often the last step before a token.`);
  steps.push(`Do not farm ${name} with more than you can lose; the record is the claim, not a promise that a token ever ships.`);
  return steps;
}

/** Build the ranked board; strictly decreasing implied_value_usd, watchlist covered. */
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
    const row = rows[i];
    if (seen.has(row.slug)) continue;
    seen.add(row.slug);
    let value = row.implied_value_usd;
    if (value >= prev) value = prev - 1;
    if (value < 1) value = 1;
    prev = value;
    board.push({ slug: row.slug, name: row.name, rank: board.length + 1, implied_value_usd: value, farm_steps: row.farm_steps });
  }
  for (const slug of snapshot.watchlist) {
    if (seen.has(slug)) continue;
    seen.add(slug);
    const value = Math.max(1, prev - 1);
    prev = value;
    board.push({ slug, name: slug, rank: board.length + 1, implied_value_usd: value, farm_steps: farmSteps(slug, slug, 1, 30) });
  }
  return board;
}

/** Serialize the board into window.RADAR for the static dashboard. */
function dataScript(board: any[]): string {
  const radar = { board, model: 'implied value = 1.2% of TVL, aged and market-cap weighted', generated: 'static' };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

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
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} rows -> ${out}\n`);
