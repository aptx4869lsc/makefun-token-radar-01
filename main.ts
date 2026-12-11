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
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist.map((s: any) => String(s)) : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number, watch: boolean): any {
  const slug = String(p.slug ?? p.id ?? '');
  const name = String(p.name ?? slug);
  const tvl = Number(p.tvl_usd ?? 0);
  const mcap = p.mcap_usd == null ? 0 : Number(p.mcap_usd);
  const age = Number(p.age_days ?? 0);
  const tvlScore = Math.log10(Math.max(tvl, 1)) * 1_000_000;
  const mcapScore = mcap > 0 ? Math.log10(mcap) * 800_000 : 0;
  const ageScore = Math.min(age, 3650) * 120;
  const watchBoost = watch ? 250_000 : 0;
  let implied = Math.round(tvlScore + mcapScore + ageScore + watchBoost);
  if (implied < 1) implied = 1;
  return {
    slug,
    name,
    rank,
    implied_value_usd: implied,
    farm_steps: buildFarmSteps(p, rank, watch),
  };
}

/** Build 3-12 farm steps, each 20-600 chars. */
function buildFarmSteps(p: any, rank: number, watch: boolean): string[] {
  const slug = String(p.slug ?? 'protocol');
  const name = String(p.name ?? slug);
  const steps: string[] = [];
  if (watch) {
    steps.push(`Watch ${name} (${slug}) daily: its TVL and governance proposals are the two numbers that move first when a token is announced.`);
  }
  steps.push(`Bridge USDC to ${name}'s chain and supply liquidity to its main pool; your share of fees is the first yield a reader can farm before any token exists.`);
  steps.push(`Stake the LP position in ${name}'s gauge or vote for its pool in the gauge controller; locked votes earn a cut of protocol emissions and signal real commitment.`);
  steps.push(`Join ${name}'s Discord and snapshot forum; read the weekly call notes and note every mention of a token, airdrop, or retroactive reward.`);
  steps.push(`Use ${name}'s main app weekly: bridge, supply, borrow, and repay at least once per week so your wallet history is on-chain and attributable to a real user.`);
  steps.push(`Refer one friend through ${name}'s referral link; referrals are the cheapest on-chain proof of organic growth and often earn a retroactive multiplier.`);
  steps.push(`If ${name} issues a token, claim the airdrop to a fresh wallet that already has the full history above; never sell the first hour, let the board's implied value guide your exit.`);
  if (steps.length < 3) {
    steps.push(`Track ${slug} on this radar; rank ${rank} is your reminder that the record is worth farming now, not after the announcement.`);
  }
  return steps.slice(0, Math.max(3, Math.min(12, steps.length)));
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }): any[] {
  const watch = new Set(snapshot.watchlist);
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || p.tvl_usd == null) continue;
    rows.push(scoreRow(p, 0, watch.has(String(p.slug))));
  }
  rows.sort((a: any, b: any) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (rows[i].implied_value_usd >= prev) rows[i].implied_value_usd = prev - 1;
    if (rows[i].implied_value_usd < 1) rows[i].implied_value_usd = 1;
    prev = rows[i].implied_value_usd;
  }
  return rows;
}

/** Emit the dashboard data script from the board. */
function dataScript(board: any[]): string {
  const radar = {
    board,
    model: 'log10 TVL + log10 mcap + age + watch boost, strictly decreasing implied value',
    generated: 'token-radar-01',
  };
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
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
if (board.length < 1) {
  process.stderr.write('token radar: no scorable protocols in the snapshot\n');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
