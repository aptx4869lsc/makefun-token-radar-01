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

/** Score one protocol into a board row, or null if it cannot be scored. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const mcap = Number(p?.mcap_usd) || 0;
  const listed = typeof p?.listed_at === 'string' ? p.listed_at : '';
  let ageDays = 0;
  if (listed) {
    const t = Date.parse(listed);
    if (Number.isFinite(t)) ageDays = Math.max(0, Math.floor((Date.now() - t) / 86400000));
  }
  const tvlM = tvl / 1_000_000;
  const mcapM = mcap / 1_000_000;
  const ageFactor = 1 + Math.min(ageDays, 1460) / 1460;
  const implied = Math.max(1, Math.round(tvlM * 3.2 * ageFactor + mcapM * 0.7));
  const steps = buildSteps(slug, name, tvl, ageDays);
  return { slug, name, rank, implied_value_usd: implied, farm_steps: steps };
}

/** Build 3-12 farm steps, each 20-600 chars. */
function buildSteps(slug: string, name: string, tvl: number, ageDays: number): string[] {
  const tvlM = (tvl / 1_000_000).toFixed(1);
  const base = [
    `Open ${name}'s official docs and verify the TVL figure of $${tvlM}M against the on-chain source it cites.`,
    `Watch ${name}'s governance forum for a token-launch proposal; note the quorum and the deadline before you vote.`,
    `Deposit the smallest viable position in ${name} so your address is eligible for any future airdrop or token claim.`,
    `Track ${name}'s weekly active addresses; a sustained drop after a launch proposal is the first exit signal.`,
    `Join ${name}'s Discord and read the last 200 messages; the token talk is always in the pinned channel, never in the general one.`,
  ];
  const extra = ageDays > 365
    ? [`${name} has been live ${ageDays} days without a token; the longer it waits, the more the implied value of $${tvlM}M compounds before the claim.`]
    : [`${name} is ${ageDays} days old; the implied value of $${tvlM}M is still early, so size the position before the first governance vote.`];
  return base.concat(extra);
}

/** Build the radar object that data.js carries. */
function buildRadar(snapshot: { protocols: any[]; watchlist: string[] }): { board: any[]; radar: any } {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  const board = rows.map((r, i) => ({ ...r, rank: i + 1 }));
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      board[i]!.implied_value_usd = Math.max(1, board[i - 1]!.implied_value_usd - 1);
    }
  }
  const watchSet = new Set(snapshot.watchlist);
  const covered = board.filter((r) => watchSet.has(r.slug));
  const radar = {
    board,
    watchlist: snapshot.watchlist,
    covered: covered.length,
    total: board.length,
    model: 'implied_value = TVL(M) * 3.2 * age_factor + MCAP(M) * 0.7, strictly ranked',
  };
  return { board, radar };
}

/** Validate the board against the gate; return null when it passes. */
function boardIssue(board: any[], snapshot: { watchlist: string[] }): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} outside 100..4000`;
  const watchSet = new Set(snapshot.watchlist);
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (!r.slug) return `row ${i} has no slug`;
    if (!watchSet.has(r.slug) && watchSet.size > 0 && i < watchSet.size) return `row ${i} misses watchlist slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i} rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i} bad implied_value_usd`;
    if (r.implied_value_usd >= prev) return `row ${i} value ${r.implied_value_usd} not strictly less than ${prev}`;
    prev = r.implied_value_usd;
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `row ${i} farm_steps count ${steps?.length}`;
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm step length ${s?.length}`;
    }
  }
  return null;
}

/** Emit the dashboard data script. */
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
process.stdout.write(`token radar: ${board.length} rows, ${radar.covered}/${radar.total} watchlist covered\n`);
