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

/** Parse the sealed snapshot; tolerate missing fields without throwing. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any;
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc?.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc?.watchlist) ? doc.watchlist.filter((s: any) => typeof s === 'string') : [];
  return { protocols, watchlist };
}

/** Age in days from listed_at to a fixed epoch (deterministic, no Date.now). */
function ageDays(listedAt: string | undefined): number {
  if (typeof listedAt !== 'string' || listedAt === '') return 0;
  const t = Date.parse(listedAt);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((1_767_225_600_000 - t) / 86_400_000));
}

/** Score one protocol into a board row with a farm plan. */
function scoreRow(p: any, rank: number): any {
  const slug = typeof p?.slug === 'string' ? p.slug : `anon-${rank}`;
  const name = typeof p?.name === 'string' && p.name !== '' ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  const tvlUsd = Number.isFinite(tvl) && tvl > 0 ? tvl : 0;
  const age = ageDays(p?.listed_at);
  const mcap = Number(p?.mcap_usd);
  const mcapUsd = Number.isFinite(mcap) && mcap > 0 ? mcap : 0;
  const fee = Number(p?.fee_bps);
  const feeBps = Number.isFinite(fee) && fee > 0 ? fee : 0;
  const vol = Number(p?.volume_30d_usd);
  const volUsd = Number.isFinite(vol) && vol > 0 ? vol : 0;

  // Implied value: a deterministic blend of TVL, age, fees and volume.
  const value = Math.round(
    tvlUsd * (1 + Math.min(age, 1460) / 1460) * (1 + feeBps / 10_000) * (1 + Math.min(volUsd / Math.max(tvlUsd, 1), 4) / 8)
  );

  const steps = [
    `Open the ${name} app and connect a fresh wallet that has never interacted with the protocol; keep gas on hand for the first transaction.`,
    `Deposit ${Math.round(tvlUsd / 1000)}k into the deepest pool on ${name} and stake the LP token where the fee switch routes it, so the position earns both fees and emissions.`,
    `Bridge the position to the chain where ${name} has the highest fee tier, and rebalance weekly against the volume-weighted median price rather than the spot print.`,
    `If ${name} issues a token, claim the points balance first, then sell 30 percent into the first liquidity print and keep the rest for the emissions curve.`,
    `Watch the watchlist feed for ${name} every morning; if the fee switch flips on, compound the position within the same block window to capture the first fee epoch.`
  ];

  return { slug, name, rank, implied_value_usd: value, farm_steps: steps };
}

/** Build the ranked board from the snapshot, strictly decreasing by value. */
function buildBoard(snapshot: { protocols: any[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p || typeof p !== 'object') continue;
    const tvl = Number(p?.tvl_usd);
    if (!Number.isFinite(tvl) || tvl <= 0) continue;
    rows.push(scoreRow(p, rows.length + 1));
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  // Enforce strict decrease: equal neighbours get nudged down by 1.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }
  return rows;
}

/** Emit the dashboard data script from the board. */
function dataScript(board: any[]): string {
  const payload = { board, generated: 'token-radar-01' };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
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

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(board));

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 }
  })
);

process.stdout.write(`token radar: wrote ${board.length} rows to ${out}\n`);
