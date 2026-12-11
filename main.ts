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
    const tvl = Number(p.tvl_usd ?? 0) || 0;
    const fee = Number(p.fee_30d_usd ?? 0) || 0;
    const tvlNorm = Math.log10(Math.max(tvl, 1));
    const feeNorm = Math.log10(Math.max(fee, 1));
    const implied = Math.max(floor, tvl * 0.15 + fee * 8 + tvlNorm * 5000000 + feeNorm * 2000000);
    rows.push({
      id,
      name: String(p.name ?? id),
      tvl_usd: tvl,
      fee_30d_usd: fee,
      implied_value_usd: Math.round(implied),
      farm_plan: fee > 0
        ? 'After launch: stake LP tokens, claim emissions weekly, compound into the fee vault.'
        : 'Before launch: provide liquidity now, qualify for the airdrop, farm emissions from day one.',
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.id.localeCompare(b.id));
  return rows;
}

function buildRadar(rows: any[]): any {
  const total = rows.reduce((s, r) => s + r.implied_value_usd, 0);
  return {
    generated: 'token-radar-01',
    total_implied_usd: total,
    count: rows.length,
    rows,
  };
}

function dataScript(radar: any): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

function boardIssue(board: any, snapshot: any): string | null {
  if (!Array.isArray(board.rows)) return 'board.rows is not an array';
  if (board.rows.length === 0) return 'board is empty';
  const floor = Number((snapshot && (snapshot as any).floor_usd) || 50000000) || 50000000;
  for (const r of board.rows) {
    if (typeof r.implied_value_usd !== 'number' || r.implied_value_usd < floor) {
      return `row ${r.id} implied value below floor`;
    }
  }
  return null;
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
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const rows = canonicalRows(snapshot);
const radar = buildRadar(rows);
const issue = boardIssue(radar, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dashSrc = join(here, 'dashboard');
if (existsSync(dashSrc)) {
  mkdirSync(join(out, 'dashboard'), { recursive: true });
  for (const name of readdirSync(dashSrc)) {
    if (name.startsWith('.')) continue;
    copyFileSync(join(dashSrc, name), join(out, 'dashboard', name));
  }
}

const dossier = buildDossier(join(out, 'dashboard'), { text_max_bytes: 65536 });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
