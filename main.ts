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

/** Parse the snapshot leniently: missing fields never throw. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any;
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc?.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc?.watchlist) ? doc.watchlist.filter((s: any) => typeof s === 'string') : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const mcap = Number(p?.mcap_usd);
  const ageDays = Number(p?.age_days);
  let age = Number.isFinite(ageDays) && ageDays >= 0 ? ageDays : 0;
  if (!Number.isFinite(age) && typeof p?.listed_at === 'string') {
    const t = Date.parse(p.listed_at);
    if (Number.isFinite(t)) age = Math.max(0, (Date.now() - t) / 86400000);
  }
  const tvlLog = Math.log10(tvl);
  const mcapFactor = Number.isFinite(mcap) && mcap > 0 ? Math.log10(mcap) : 0;
  const ageFactor = 1 + Math.min(age, 365 * 5) / (365 * 5);
  const base = 1000 * (0.55 * tvlLog + 0.25 * mcapFactor + 0.2 * ageFactor);
  const implied = Math.max(1, Math.round(base));
  const steps = buildFarmSteps(p, implied);
  return { slug, name, rank, implied_value_usd: implied, farm_steps: steps };
}

/** 3-12 farm steps, each 20-600 chars, derived from the protocol record. */
function buildFarmSteps(p: any, implied: number): string[] {
  const slug = typeof p?.slug === 'string' ? p.slug : 'this protocol';
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  const tvlStr = Number.isFinite(tvl) ? `$${Math.round(tvl / 1000)}K` : 'an unreported TVL';
  const steps = [
    `Open ${name}'s official docs and lock in the launch criteria before the crowd does.`,
    `Track ${slug} on-chain: watch the treasury multisig and the governance forum for a token vote.`,
    `Farm the LP pools that the protocol's own incentives point at first, not the ones a tweet points at.`,
    `Bridge capital into the chain ${name} actually runs on, so you can act the second a snapshot is announced.`,
    `Stake the governance or liquidity position that earns the emission, and compound it weekly.`,
    `Join the Discord and read the pinned channels; the airdrop usually rewards the quiet contributors.`,
    `Run the testnet quests and submit bug reports; quality beats quantity when the team scores them.`,
    `Keep a written log of every campaign you complete, with screenshots, so an appeal is never needed.`,
    `Diversify across three protocols like ${slug} rather than betting the farm on one snapshot date.`,
    `Sell half into the first liquidity pop after the token lists, and let the rest ride the momentum.`,
    `Rebalance monthly: TVL at ${tvlStr} can flip a ranking, so re-rank your board and rotate.`,
    `Exit before the unlock cliff hits; the implied ${implied.toLocaleString()} USD is a claim, not a promise.`,
  ];
  return steps.slice(0, 12);
}

/** Build the ranked board: strictly decreasing implied_value_usd, ranks 1..N. */
function buildBoard(snapshot: { protocols: any[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  const board: any[] = [];
  for (let i = 0; i < rows.length; i++) {
    let value = rows[i].implied_value_usd;
    if (i > 0 && value >= board[i - 1].implied_value_usd) value = board[i - 1].implied_value_usd - 1;
    board.push({ ...rows[i], rank: i + 1, implied_value_usd: Math.max(1, value) });
  }
  return board;
}

/** Emit the dashboard data script from the board. */
function dataScript(board: any[]): string {
  const payload = { board, model: 'implied-value v1: TVL log + mcap log + age factor' };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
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
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));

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
