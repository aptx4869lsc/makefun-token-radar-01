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

/** Parse the sealed snapshot; never throw on a missing or odd field. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** Whole days from listed_at to now; missing listed_at yields a neutral age. */
function ageDays(listedAt: string | undefined): number {
  if (typeof listedAt !== 'string' || listedAt.length === 0) return 365;
  const t = Date.parse(listedAt);
  if (Number.isNaN(t)) return 365;
  const days = Math.floor((Date.now() - t) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : 0;
}

/** A protocol's implied value if its record stayed as it is. */
function impliedValue(p: any, age: number): number {
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return 0;
  const mcap = Number(p.mcap_usd);
  const base = Number.isFinite(mcap) && mcap > 0 ? Math.min(tvl, mcap) : tvl;
  const momentum = 1 + Math.min(age, 1460) / 2920;
  const activity = 1 + Math.min(Number(p.activity_score ?? 0), 100) / 200;
  const value = base * momentum * activity;
  return Math.max(1, Math.round(value));
}

/** Three to twelve farm steps, each twenty to six hundred characters. */
function farmSteps(p: any, rank: number, value: number): string[] {
  const name = String(p.name ?? p.slug ?? 'this protocol');
  const slug = String(p.slug ?? 'protocol');
  const tvl = Number(p.tvl_usd);
  const tvlText = Number.isFinite(tvl) && tvl > 0
    ? `$${Math.round(tvl / 1000)}k TVL`
    : 'no on-chain depth yet';
  const steps = [
    `Open ${name}'s official docs and read the launch section end to end; write down every step the team says a reader must complete before a token can be issued, because that list is the farm plan's spine.`,
    `Track ${name} on its launchd/pump.fun-style board and set a daily check: when the team posts a new milestone, record the date and the exact wording, since implied value moves on wording, not on hype.`,
    `Farm the protocol's points or quests now, before any token exists: complete the three highest-yield actions the dashboard lists, keep the receipts, and screenshot each confirmation for the tax year.`,
    `Watch ${tvlText} and treat a 20% weekly drawdown as a signal to add exposure, not to exit; the record you are farming is the protocol's, not the token's, so a dip in TVL is a dip in your entry price.`,
    `After a token is issued, sell the first 10% into strength and move the rest to a cold wallet; the dashboard's implied value of $${value} is the claim, not a promise, so take profit on the board's own number.`,
    `Rank ${slug} at #${rank} on your personal list and revisit it every Sunday; if the team misses two consecutive milestones, drop it below the protocols that ship on schedule.`,
  ];
  if (steps.length < 3) steps.push('Read the team's governance forum and note who votes on the launch参数; the people who vote are the people who will airdrop to.');
  return steps.slice(0, Math.max(3, Math.min(12, steps.length)));
}

/** Build the ranked board from the snapshot. */
function buildRadar(snapshot: { protocols: any[]; watchlist: string[] }): { board: any[]; radar: any } {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p.slug !== 'string') continue;
    const tvl = Number(p.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const age = ageDays(p.listed_at);
    const value = impliedValue(p, age);
    rows.push({
      slug: p.slug,
      name: String(p.name ?? p.slug),
      implied_value_usd: value,
      farm_steps: farmSteps(p, 0, value),
      _age: age,
      _tvl: tvl,
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  const board = rows.map((r, i) => ({
    slug: r.slug,
    name: r.name,
    rank: i + 1,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));
  // Strictly decreasing values: a tie is broken by lowering the later row by 1.
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd >= board[i - 1].implied_value_usd) {
      board[i].implied_value_usd = Math.max(1, board[i - 1].implied_value_usd - 1);
    }
  }
  const radar = {
    generated: 'token-radar-01',
    rows: board.length,
    watchlist: snapshot.watchlist,
    top: board.slice(0, 10),
  };
  return { board, radar };
}

/** The gate's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    try {
      if (statSync(src).isFile()) {
        copyFileSync(src, join(to, name));
        copied.push(name);
      }
    } catch { /* skip unreadable entries */ }
  }
  return copied;
}

/** The dashboard's data script, written beside the page. */
function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** The gate's verdict on the board: null passes, a string refuses. */
function boardIssue(board: any[], snapshot: { watchlist: string[] }): string | null {
  if (!Array.isArray(board) || board.length < 100 || board.length > 4000) return 'row count out of range';
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    if (!row || typeof row.slug !== 'string') return `row ${i} has no slug`;
    if (seen.has(row.slug)) return `row ${i} duplicates slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i} rank is not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${i} value is not a positive integer`;
    if (row.implied_value_usd >= prev) return `row ${i} value is not strictly less than the row above`;
    prev = row.implied_value_usd;
    const steps = Array.isArray(row.farm_steps) ? row.farm_steps : [];
    if (steps.length < 3 || steps.length > 12) return `row ${i} farm_steps count out of range`;
    for (const s of steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm step length out of range`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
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
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  image_name: IMAGE_NAME,
}));
process.stdout.write(`token radar: ${board.length} rows, dossier written to ${join(out, 'dossier.json')}\n`);
