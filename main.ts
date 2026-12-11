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
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const mcap = Number(p.mcap_usd);
  const ageDays = Number(p.age_days);
  const listedAt = Date.parse(p.listed_at ?? '');
  const age = Number.isFinite(ageDays) && ageDays > 0
    ? ageDays
    : (Number.isFinite(listedAt) && listedAt > 0 ? Math.max(1, Math.floor((Date.now() - listedAt) / 86400000)) : 30);
  const tvlLog = Math.log10(tvl);
  const mcapBoost = Number.isFinite(mcap) && mcap > 0 ? Math.log10(mcap) : 0;
  const ageFactor = 1 + Math.min(0.5, Math.max(-0.3, (age - 180) / 1000));
  const category = typeof p.category === 'string' ? p.category : 'other';
  const catBonus: Record<string, number> = { defi: 0.12, bridge: 0.08, 'liquid-staking': 0.06, restaking: 0.05, 'ai-agent': 0.04, 'meme': -0.05 };
  const cat = catBonus[category] ?? 0;
  const value = Math.round(1000 * (tvlLog * 900 + mcapBoost * 120 + 40) * ageFactor * (1 + cat));
  const name = typeof p.name === 'string' && p.name ? p.name : slug;
  const steps = farmSteps(p, value);
  return { slug, name, rank, implied_value_usd: Math.max(1, value), farm_steps: steps };
}

/** Build 3-12 farm steps, each 20-600 chars. */
function farmSteps(p: any, value: number): string[] {
  const slug = typeof p.slug === 'string' ? p.slug : 'this protocol';
  const tvl = Number(p.tvl_usd) || 0;
  const tvlStr = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(tvl);
  const steps: string[] = [];
  steps.push(`Open ${slug}'s dashboard and read its TVL trend over the last 30 days before you touch anything else; a ${tvlStr} TVL that is flat while peers climb is the first red flag.`);
  steps.push(`Bridge a small position to ${slug} and use its core product once this week; a protocol you have never used is a lottery ticket, not a farm.`);
  steps.push(`Join ${slug}'s governance channel and vote in the next proposal that moves fees or emissions; voters who show up early get the largest weight.`);
  steps.push(`Stake your position in ${slug}'s main pool and claim every reward without compounding until you see the APR hold above peers for two weeks.`);
  steps.push(`Read ${slug}'s tokenomics doc and note the emission schedule; if emissions front-load, sell the first third into strength and keep the rest.`);
  steps.push(`Watch ${slug}'s team for a token announcement; the window between the first hint and the claim page is where the free money lives.`);
  steps.push(`Farm the highest-APR pool on ${slug} that you understand, and ignore any pool whose APR is more than double the next-best pool.`);
  steps.push(`Track ${slug}'s security audits and any bug bounty payouts; a clean audit history is worth more than a higher headline yield.`);
  steps.push(`Diversify across two other protocols in ${slug}'s category so a single exploit or a token dump cannot end your run.`);
  steps.push(`Take profit at a 2x gain on the farmed position and let the rest ride; a bag you refuse to sell is a bag you do not own.`);
  const n = value > 50000 ? 10 : value > 10000 ? 8 : 6;
  return steps.slice(0, Math.max(3, Math.min(12, n)));
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  return rows;
}

/** Emit the dashboard data script. */
function dataScript(board: any[]): string {
  const radar = {
    board,
    model: 'implied value = TVL log-scale x age factor x category bonus, ranked strictly descending',
    generated: 'token-radar-01',
  };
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
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));

process.stdout.write(`token radar: ${board.length} protocols scored, board written to ${out}\n`);
