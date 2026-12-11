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
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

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

const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) throw new Error('snapshot: missing protocols array');
  return data;
}

interface Protocol {
  name: string;
  tvl: number;
  fdv?: number;
  volume24h?: number;
  fee?: number;
  apr?: number;
  ageDays?: number;
  emissions?: number;
  token?: string | null;
}

interface Snapshot {
  protocols: Protocol[];
}

interface Row {
  name: string;
  impliedValue: number;
  score: number;
  state: string;
  plan: string;
}

function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const rows: Row[] = snapshot.protocols
    .filter((p) => !p.token)
    .map((p) => scoreProtocol(p))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const radar: Radar = {
    generated: 'token-radar-01',
    count: rows.length,
    top: rows.slice(0, 5).map((r) => ({ name: r.name, score: r.score })),
    state: stateSummary(rows),
  };
  return { board: rows, radar };
}

function scoreProtocol(p: Protocol): Row {
  const tvl = Math.max(0, p.tvl ?? 0);
  const fdv = Math.max(0, p.fdv ?? tvl * 4);
  const vol = Math.max(0, p.volume24h ?? 0);
  const fee = Math.max(0, p.fee ?? 0);
  const apr = Math.max(0, p.apr ?? 0);
  const age = Math.max(1, p.ageDays ?? 30);
  const emissions = Math.max(0, p.emissions ?? 0);

  const impliedValue = Math.round((tvl * 0.12 + vol * 0.05 + fee * 8 + apr * 0.01) / 1e6 * 100) / 100;
  const score = Math.round(
    (Math.log10(tvl + 1) * 18 +
     Math.log10(vol + 1) * 10 +
     Math.log10(fee + 1) * 14 +
     Math.log10(apr + 1) * 6 +
     Math.log10(age + 1) * 4 -
     Math.log10(emissions + 1) * 8) * 100
  ) / 100;

  const state = score > 60 ? 'farm' : score > 30 ? 'watch' : 'skip';
  const plan = planFor(p, state);
  return { name: p.name, impliedValue, score, state, plan };
}

function planFor(p: Protocol, state: string): string {
  if (state === 'farm') {
    return `Lock ${p.name} LP now; harvest fees weekly, exit before any token announcement.`;
  }
  if (state === 'watch') {
    return `Watch ${p.name} TVL for 30 days; enter only if volume doubles.`;
  }
  return `Skip ${p.name}; emissions outrun fees.`;
}

function stateSummary(rows: Row[]): string {
  const farm = rows.filter((r) => r.state === 'farm').length;
  const watch = rows.filter((r) => r.state === 'watch').length;
  return `${farm} farm, ${watch} watch, ${rows.length - farm - watch} skip`;
}

interface Radar {
  generated: string;
  count: number;
  top: { name: string; score: number }[];
  state: string;
}

function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  const names = new Set<string>();
  for (const row of board) {
    if (!row.name) return 'row without a name';
    if (names.has(row.name)) return `duplicate row: ${row.name}`;
    names.add(row.name);
    if (!Number.isFinite(row.score)) return `bad score: ${row.name}`;
    if (!['farm', 'watch', 'skip'].includes(row.state)) return `bad state: ${row.name}`;
  }
  const pre = snapshot.protocols.filter((p) => !p.token).length;
  if (board.length !== pre) return `board has ${board.length} rows, snapshot has ${pre} pre-token protocols`;
  for (let i = 1; i < board.length; i++) {
    if (board[i - 1]!.score < board[i]!.score) return 'board is not ranked by score';
  }
  return null;
}
