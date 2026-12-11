// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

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

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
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
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);

function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) throw new Error('snapshot: protocols must be an array');
  return parsed;
}

interface Snapshot {
  protocols: Protocol[];
}

interface Protocol {
  slug: string;
  name: string;
  tvl: number;
  fdv: number;
  fdv_tvl: number;
  launch?: string;
  emissions?: number;
  staking?: number;
  fees?: number;
}

interface BoardRow {
  slug: string;
  name: string;
  implied_value: number;
  implied_value_usd: number;
  tvl: number;
  fdv: number;
  fdv_tvl: number;
  rank: number;
  farm_plan: string;
}

interface Radar {
  rows: BoardRow[];
  model: string;
}

function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const implied = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name,
      implied_value: implied,
      implied_value_usd: implied,
      tvl: p.tvl,
      fdv: p.fdv,
      fdv_tvl: p.fdv_tvl,
      rank: 0,
      farm_plan: farmPlan(p),
    };
  });
  rows.sort((a, b) => b.implied_value - a.implied_value || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return { board: rows, radar: { rows, model: 'implied-value v1' } };
}

function impliedValue(p: Protocol): number {
  const base = p.fdv_tvl > 0 ? p.fdv / p.fdv_tvl : 0;
  const emission = (p.emissions ?? 0) > 0 ? 1 / (1 + p.emissions) : 1;
  const staking = (p.staking ?? 0) > 0 ? 1 + p.staking : 1;
  const fees = (p.fees ?? 0) > 0 ? 1 + p.fees : 1;
  return base * emission * staking * fees;
}

function farmPlan(p: Protocol): string {
  if ((p.staking ?? 0) > 0) return 'stake now, claim emissions after launch';
  if ((p.fees ?? 0) > 0) return 'provide liquidity, collect fees';
  return 'watch TVL, provide liquidity before launch';
}

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.slug) return 'row missing slug';
    if (!row.name) return 'row missing name';
    if (typeof row.implied_value !== 'number') return 'row missing implied_value';
  }
  return null;
}

function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
