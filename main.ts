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

/** Parse the sealed snapshot; tolerate missing fields. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any = {};
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row. */
function scoreRow(p: any, rank: number): any | null {
  const slug = typeof p?.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const name = typeof p.name === 'string' && p.name ? p.name : slug;
  const tvl = Number(p?.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const mcap = Number(p?.mcap_usd);
  const mcapFactor = Number.isFinite(mcap) && mcap > 0 ? 1 + Math.min(mcap / 1e9, 2) : 1;
  const listedAt = typeof p?.listed_at === 'string' ? Date.parse(p.listed_at) : NaN;
  const ageDays = Number.isFinite(listedAt) ? Math.max(1, (Date.now() - listedAt) / 86_400_000) : 365;
  const ageFactor = 1 + Math.min(Math.log10(ageDays + 1) / 4, 0.5);
  const value = Math.max(1, Math.round(tvl * mcapFactor * ageFactor));
  const steps = farmSteps(p, value);
  return { slug, name, rank, implied_value_usd: value, farm_steps: steps };
}

/** Build 3-12 farm steps, each 20-600 chars. */
function farmSteps(p: any, value: number): string[] {
  const name = typeof p?.name === 'string' && p.name ? p.name : 'this protocol';
  const slug = typeof p?.slug === 'string' ? p.slug : 'protocol';
  const tvl = Number(p?.tvl_usd) > 0 ? Math.round(Number(p?.tvl_usd)) : 0;
  const base = [
    `Open ${name}'s official docs and read the token-allocation section before you touch anything else.`,
    `Bridge enough stablecoins to cover gas plus a buffer, then stake in ${name} to earn the base yield.`,
    `Snapshot your position right before any governance vote so your weight is recorded on chain.`,
    `If ${name} ever issues a token, claim the retro-drop with the same address you farmed from day one.`,
    `Exit into stablecoins when the implied value of ${value.toLocaleString()} USD is exceeded by the market price.`,
  ];
  const extra = [
    `Watch ${slug} on the watchlist and set a price alert at twice your entry cost.`,
    `Compound your rewards weekly instead of claiming daily so the annualized rate stays above 8 percent.`,
    `Avoid leverage here: a 3x position on a pre-token protocol is how you lose the farm before the airdrop.`,
    `Diversify across three protocols in the same sector so one exploit does not wipe the year.`,
    `Keep a written log of every transaction so tax season does not turn into archaeology.`,
    `Talk to the ${name} community on their official channel, not on DMs from strangers.`,
  ];
  const steps = base.slice(0, 5);
  if (tvl > 50_000_000) steps.push(extra[0]!, extra[1]!);
  if (tvl > 200_000_000) steps.push(extra[2]!, extra[3]!);
  steps.push(extra[4]!);
  return steps.slice(0, 12);
}

/** Build the ranked board from the snapshot. */
function buildBoard(snapshot: { protocols: any[] }): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rows.length; i++) rows[i]!.rank = i + 1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }
  return rows;
}

/** Emit the dashboard data script from the board. */
function dataScript(rows: any[]): string {
  const payload = { board: { rows }, radar: { generated: 'token-radar-01', count: rows.length } };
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
    const st = statSync(src);
    if (!st.isFile()) continue;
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
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${board.length} protocols ranked, board + dossier written to ${out}\n`);
