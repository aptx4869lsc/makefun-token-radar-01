// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray((snapshot && (snapshot as any).protocols)) ? (snapshot as any).protocols : [];
  const floor = Number((snapshot && (snapshot as any).floor_usd) || 50000000) || 50000000;
  const seen: Record<string, boolean> = {};
  const rows: any[] = [];
  for (const p of protos) {
    if (!p || typeof p !== 'object') continue;
    const id = String(p.id ?? p.slug ?? '');
    if (!id || seen[id]) continue;
    seen[id] = true;
    const tvl = Number(p.tvl_usd) || 0;
    const fdv = Number(p.fdv_usd) || 0;
    const tvl24 = Number(p.tvl_24h_usd) || 0;
    const fdv24 = Number(p.fdv_24h_usd) || 0;
    const vol24 = Number(p.volume_24h_usd) || 0;
    const fee = Number(p.fee_usd) || 0;
    const rev = Number(p.revenue_usd) || 0;
    const tvlDelta = tvl24 > 0 ? (tvl - tvl24) / tvl24 : 0;
    const fdvDelta = fdv24 > 0 ? (fdv - fdv24) / fdv24 : 0;
    const volRatio = tvl > 0 ? vol24 / tvl : 0;
    const feeRatio = tvl > 0 ? fee / tvl : 0;
    const revRatio = tvl > 0 ? rev / tvl : 0;
    const implied = Math.max(floor, tvl * (1 + tvlDelta * 0.5 + fdvDelta * 0.3 + volRatio * 0.1 + feeRatio * 0.05 + revRatio * 0.05));
    rows.push({
      id,
      name: String(p.name ?? id),
      tvl,
      fdv,
      tvl24,
      fdv24,
      vol24,
      fee,
      rev,
      tvlDelta,
      fdvDelta,
      volRatio,
      feeRatio,
      revRatio,
      implied,
      score: implied,
    });
  }
  rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return rows;
}

function boardIssue(rows: any[], snapshot: any): string | null {
  if (!Array.isArray(rows) || rows.length === 0) return 'empty board';
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r || typeof r.id !== 'string' || !r.id) return 'row missing id';
    if (ids.has(r.id)) return `duplicate id ${r.id}`;
    ids.add(r.id);
    if (typeof r.score !== 'number' || !isFinite(r.score)) return `bad score for ${r.id}`;
    if (typeof r.implied !== 'number' || !isFinite(r.implied)) return `bad implied for ${r.id}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].score > rows[i - 1].score) return `board not sorted at ${rows[i].id}`;
  }
  return null;
}

function dataScript(rows: any[]): string {
  const radar = {
    generated: 'token-radar-01',
    rows,
  };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

function buildRadar(snapshot: any): { board: any[]; radar: any } {
  const rows = canonicalRows(snapshot);
  return { board: rows, radar: { generated: 'token-radar-01', rows } };
}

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

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), dataScript(board));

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


const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65536 });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
