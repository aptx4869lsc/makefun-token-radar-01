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

/** Age in days from listed_at (ISO string or epoch ms). */
function ageDays(p: any, now: number): number {
  const t = p.listed_at ?? p.listedAt ?? p.created_at ?? p.createdAt;
  if (t === undefined || t === null || t === '') return 0;
  const ms = typeof t === 'number' ? t : Date.parse(String(t));
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((now - ms) / 86_400_000));
}

/** Implied value: a deterministic model over the record, never a prediction of issuance. */
function impliedValue(p: any, now: number): number {
  const tvl = Number(p.tvl_usd ?? p.tvl ?? 0);
  const mcap = Number(p.mcap_usd ?? p.mcap ?? 0);
  const age = ageDays(p, now);
  const base = Math.max(0, tvl) + Math.max(0, mcap) * 0.25;
  const ageFactor = 1 + Math.min(2, age / 365);
  const activity = Math.max(0, Number(p.activity_score ?? p.activity ?? 0));
  const value = base * ageFactor * (1 + Math.min(1, activity / 100));
  if (value <= 0) return 0;
  return Math.max(1, Math.floor(value));
}

/** Farm plan: 3-12 concrete steps, each 20-600 chars. */
function farmSteps(p: any, rank: number): string[] {
  const slug = String(p.slug ?? p.name ?? 'protocol');
  const name = String(p.name ?? slug);
  const tvl = Number(p.tvl_usd ?? p.tvl ?? 0);
  const steps = [
    `Watch ${name} (${slug}) on-chain: track TVL ($${Math.round(tvl).toLocaleString('en-US')} today) and daily active addresses so you can tell a real launch from a shill.`,
    `Read the protocol's docs and governance page before any token announcement; know who multisigs the treasury and what a snapshot would reward.`,
    `If a token is issued, check the distribution: team, investors, community, and treasury percentages decide whether farming is worth your gas.`,
    `Farm only the gauges or pools the protocol itself subsidizes; exit the position the day emissions outrun fees, not when the forum feels warm.`,
    `Keep a written log of every claim, campaign, and deadline; the reader who keeps receipts is the one who gets paid, not the one who shilled first.`,
  ];
  const extra = rank <= 10
    ? [`This is a top-${rank} name on the board: size the position small, set a stop, and never add because a launch is rumored.`]
    : [`This is a rank-${rank} name: watch it for two full weeks before risking a single dollar; patience is the whole edge here.`];
  const all = steps.concat(extra);
  return all.slice(0, Math.max(3, Math.min(12, all.length)));
}

/** Build the ranked board: strictly decreasing implied_value_usd, ranks 1..N. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }, now: number) {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const slug = String(p.slug ?? '');
    if (!slug) continue;
    const tvl = Number(p.tvl_usd ?? p.tvl ?? 0);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    const value = impliedValue(p, now);
    if (value <= 0) continue;
    rows.push({
      slug,
      name: String(p.name ?? slug),
      implied_value_usd: value,
      farm_steps: farmSteps(p, 0),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
    rows[i].rank = i + 1;
    rows[i].farm_steps = farmSteps(rows[i], rows[i].rank);
  }
  return rows.slice(0, Math.max(100, Math.min(4000, rows.length)));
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
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** The dashboard's data.js: window.RADAR = {...} from the same board. */
function dataScript(rows: any[], watchlist: string[]): string {
  const radar = {
    board: { rows },
    watchlist,
    model: 'implied value = (TVL + 0.25*mcap) * age factor * activity factor; strictly decreasing; never predicts issuance',
  };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** The gate's own check on the board we wrote; refuses a board it cannot stand behind. */
function boardIssue(rows: any[], snapshot: { watchlist: string[] }): string | null {
  if (rows.length < 100) return `only ${rows.length} rows`;
  if (rows.length > 4000) return `${rows.length} rows`;
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object') return `row ${i} is not an object`;
    if (!r.slug) return `row ${i} has no slug`;
    if (seen.has(r.slug)) return `row ${i} repeats slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i} rank is ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i} value is not a positive integer`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) return `row ${i} value is not strictly less than row ${i - 1}`;
    const steps = Array.isArray(r.farm_steps) ? r.farm_steps : [];
    if (steps.length < 3 || steps.length > 12) return `row ${i} has ${steps.length} farm steps`;
    for (const s of steps) {
      const len = String(s).length;
      if (len < 20 || len > 600) return `row ${i} farm step is ${len} chars`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const now = Date.parse('2026-12-01T00:00:00.000Z');
const board = buildBoard(snapshot, now);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board, snapshot.watchlist));

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SCREENSHOT_CAPS.max, max_bytes: SCREENSHOT_CAPS.max_bytes },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
