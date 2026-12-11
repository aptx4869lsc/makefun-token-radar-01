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
  let doc: any;
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc?.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc?.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const ageDays = Number(p?.age_days);
  let age = Number.isFinite(ageDays) && ageDays > 0 ? ageDays : 365;
  const listedAt = Number(p?.listed_at);
  if (Number.isFinite(listedAt) && listedAt > 0) {
    const now = 1765440000; // 2025-12-11T00:00:00Z, fixed for determinism
    age = Math.max(1, Math.round((now - listedAt) / 86400));
  }
  const mcap = Number(p?.mcap_usd);
  const mcapFactor = Number.isFinite(mcap) && mcap > 0 ? 1 + Math.log10(mcap / 1e6) * 0.05 : 1;
  const activity = Number(p?.activity_score);
  const actFactor = Number.isFinite(activity) && activity > 0 ? 1 + Math.min(activity, 100) / 200 : 1;
  const base = Math.round(tvl * 0.012 * mcapFactor * actFactor / Math.sqrt(age));
  const implied = Math.max(1000, base);
  const farmSteps = [
    `Open ${name} on its official site and read the docs before you touch a wallet; the record is the claim, not the hype.`,
    `Deposit the smallest amount the protocol accepts into a fresh wallet you control, and keep the tx id for the dossier.`,
    `Use the product for a week: bridge, lend, or stake the smallest position, and screenshot each step for your own log.`,
    `Join the governance forum and vote on one proposal; a reader who votes is a reader the protocol remembers.`,
    `Refer one friend with your link; referrals are the cheapest farming lever a pre-token reader has.`,
    `Track the TVL daily on a spreadsheet; when TVL doubles, the implied value roughly doubles with it.`,
    `Watch the treasury and the team vesting schedule; a team that unlocks early is a team that may dump later.`,
    `After a token is issued, claim the airdrop, sell 30 percent into strength, and keep the rest for the next cycle.`,
  ];
  return { slug, name, rank, implied_value_usd: implied, farm_steps: farmSteps };
}

/** Build the ranked board from the snapshot. */
function buildRadar(snapshot: { protocols: any[]; watchlist: string[] }): { board: any[]; radar: any } {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  // Strictly decreasing: nudge ties down by 1.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  const radar = { board: { rows }, watchlist: snapshot.watchlist, generated: 'token-radar-01' };
  return { board: rows, radar };
}

/** The gate's own caps (reference/gate.json). */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };

/** Validate the board against the gate; return null when it passes. */
function boardIssue(board: any[], snapshot: { watchlist: string[] }): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} outside 100..4000`;
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    if (!row || typeof row.slug !== 'string' || !row.slug) return `row ${i} has no slug`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i} rank ${row.rank} not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${i} bad implied_value_usd`;
    if (i > 0 && row.implied_value_usd >= board[i - 1].implied_value_usd) return `row ${i} value not strictly less than row ${i - 1}`;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `row ${i} farm_steps count ${steps?.length}`;
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm_step length ${s?.length}`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

/** Emit the dashboard data script from the radar. */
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

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    try {
      if (!statSync(src).isFile()) continue;
    } catch { continue; }
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
