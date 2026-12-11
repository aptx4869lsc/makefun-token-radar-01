// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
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
    const id = String(p.id ?? p.slug ?? p.name ?? '');
    if (!id || seen[id]) continue;
    seen[id] = true;
    const tvl = Number(p.tvl_usd ?? p.tvl ?? 0) || 0;
    const fdv = Number(p.fdv_usd ?? p.fdv ?? 0) || 0;
    const fdvPct = fdv > 0 ? Math.min(1, tvl / fdv) : 0;
    const score = Math.round((tvl * (1 + fdvPct) + floor * 0.02) * 100) / 100;
    rows.push({
      id,
      name: String(p.name ?? id),
      category: String(p.category ?? 'other'),
      tvl_usd: tvl,
      fdv_usd: fdv,
      implied_value_usd: score,
      farm_plan: String(p.farm_plan ?? 'Watch TVL and FDV ratio before any airdrop claim.'),
    });
  }
  rows.sort((a: any, b: any) => (b.implied_value_usd - a.implied_value_usd) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rows;
}

function dataScript(rows: any[]): string {
  return `window.RADAR = ${JSON.stringify({ rows })};\n`;
}

const here = fileURLToPath(new URL('.', import.meta.url));
const inputFile = process.argv.includes('--input')
  ? process.argv[process.argv.indexOf('--input') + 1]!
  : '/input/snapshot.json';
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const rows = canonicalRows(snapshot);
if (rows.length === 0) {
  process.stderr.write('token radar: the model wrote a board the gate refuses: empty board\n');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), dataScript(rows));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
const dash = join(here, 'dashboard');
if (existsSync(dash)) {
  for (const name of readdirSync(dash)) {
    if (name.startsWith('.')) continue;
    const src = join(dash, name);
    if (statSync(src).isFile()) copyFileSync(src, join(out, 'dashboard', name));
  }
}
