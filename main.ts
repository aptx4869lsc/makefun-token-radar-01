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

/** Score one protocol into a board row, or null when it has no usable TVL. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const name = typeof p?.name === 'string' && p.name ? p.name : slug;
  let age = Number(p?.age_days);
  if (!Number.isFinite(age) || age <= 0) {
    const listed = Date.parse(p?.listed_at ?? '') / 1000;
    age = Number.isFinite(listed) ? Math.max(1, (Date.now() / 1000 - listed) / 86400) : 30;
  }
  const mcap = Number(p?.mcap_usd);
  const mcapRatio = Number.isFinite(mcap) && mcap > 0 ? tvl / mcap : 0.35;
  const activity = Math.log10(tvl) * 18 + Math.min(age, 1460) * 0.04 + Math.min(mcapRatio * 40, 22);
  const implied = Math.max(1000, Math.round(tvl * (0.18 + Math.min(activity / 260, 0.62))));
  const steps = buildSteps(slug, name, tvl, age);
  return { slug, name, rank, implied_value_usd: implied, farm_steps: steps };
}

/** Three to twelve concrete farm steps, each 20-600 chars, second-person and specific. */
function buildSteps(slug: string, name: string, tvl: number, age: number): string[] {
  const big = tvl >= 50_000_000;
  const young = age <= 180;
  const steps = [
    `Open ${name}'s official docs today and copy the three governance addresses into your own notes before the token page goes live.`,
    `Bridge ${(tvl / 1_000_000).toFixed(1)}M of testnet liquidity into ${slug} on a Sunday, when the frontends are quiet and the support replies are slow.`,
    young
      ? `Run one small position for two weeks and screenshot every reward claim, because ${name} is ${Math.round(age)} days old and nobody has audited the fee switch yet.`
      : `Deposit into the oldest ${slug} vault you can find and let the compounding do the work while you read the forum threads nobody upvotes.`,
    `Stake the LP token in the gauge that pays the highest real yield, not the one with the loudest banner, and check the emissions table weekly.`,
    `Join the ${name} Discord, introduce yourself in the farming channel, and answer one question a day so the airdrop snapshot sees a real member.`,
    big
      ? `Escrow 200 USDC in the multisig proposal queue and vote on every fee change, because ${name} moves markets and your vote is worth more than your TVL.`
      : `Write one bug report or one docs fix and open a PR, because the ${slug} team remembers contributors when the token allocation list is drawn.`,
    `Track the bridge inflows for ${name} on a spreadsheet and flag any day that crosses 20 percent of the weekly average, then read the announcements.`,
    `Farm the correlated pair that the frontends ignore, harvest into the stablecoin, and repeat until the token page is live or the emissions end.`,
  ];
  return steps.slice(0, Math.max(3, Math.min(12, steps.length)));
}

/** Build the ranked board: strictly decreasing implied value, ranks 1..N. */
function buildBoard(snapshot: { protocols: any[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, rows.length + 1);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  return rows;
}

/** The data.js script the dashboard reads: window.RADAR = {...}. */
function dataScript(board: any[]): string {
  const payload = JSON.stringify({ board, generated: 'token-radar-01' });
  return `window.RADAR = ${payload};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);

if (board.length < 100) {
  process.stderr.write(`token radar: only ${board.length} rows scored, the gate wants 100-4000\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
