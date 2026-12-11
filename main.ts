// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as any;
const protos: any[] = Array.isArray(snapshot?.protocols) ? snapshot.protocols : [];
const floor = Number(snapshot?.floor_usd ?? 50000000) || 50000000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function canonicalRows(s: any): any[] {
  const seen: Record<string, boolean> = {};
  const rows: any[] = [];
  for (const p of protos) {
    if (!p || typeof p !== 'object') continue;
    const id = String(p.id ?? p.address ?? p.name ?? '');
    if (!id || seen[id]) continue;
    seen[id] = true;
    const tvl = num(p.tvl_usd, 0);
    const fdv = num(p.fdv_usd, 0);
    const fee = num(p.fee_usd_daily, 0);
    const tvlNorm = Math.log1p(Math.max(tvl, 0));
    const fdvNorm = Math.log1p(Math.max(fdv, 0));
    const feeNorm = Math.log1p(Math.max(fee, 0));
    const score = Math.round(
      (tvlNorm * 0.45 + fdvNorm * 0.25 + feeNorm * 0.30) * 1000
    ) / 1000;
    rows.push({
      id,
      name: String(p.name ?? id),
      category: String(p.category ?? 'other'),
      tvl_usd: tvl,
      fdv_usd: fdv,
      fee_usd_daily: fee,
      implied_value_usd: Math.round((tvl + fdv) * 0.5),
      score,
      farm_plan: fee > 0
        ? 'Stake now, harvest fees before any token event'
        : 'Watch TVL; no fee stream to farm yet',
    });
  }
  rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return rows;
}

const board = canonicalRows(snapshot);
const radar = {
  generated: 'static',
  floor_usd: floor,
  protocols: board.length,
  categories: [...new Set(board.map((r) => r.category))].sort(),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));

const here = fileURLToPath(new URL('.', import.meta.url));
function copyDir(from: string, to: string) {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) copyFileSync(src, join(to, name));
  }
}
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
