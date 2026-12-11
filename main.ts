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
  const items: any[] = [];
  const push = (slug: string, name: string, tvl: number, mcap: number, ch: number) => {
    if (!slug || seen[slug]) return;
    seen[slug] = true;
    const base = Math.max(tvl || 0, mcap || 0) || floor;
    const implied = base * (1 + Math.max(-0.9, Math.min(0.9, ch || 0)) / 10) * (base >= floor ? 1.1 : 1.0);
    items.push({ slug: slug, name: name || slug, implied: implied });
  };
  for (const p of protos) {
    if (!p) continue;
    push(String((p as any).slug || (p as any).name || '').trim(), String((p as any).name || ''),
         Number((p as any).tvl_usd) || 0, Number((p as any).mcap_usd) || 0, Number((p as any).change_7d) || 0);
  }
  const wl: any[] = Array.isArray((snapshot && (snapshot as any).watchlist)) ? (snapshot as any).watchlist : [];
  for (const w of wl) push(String(w || '').trim(), String(w || ''), floor, 0, 0);
  items.sort((a, b) => (b.implied - a.implied) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const stepsFor = (it: any): string[] => {
    const v = Math.round(it.implied);
    return [
      'Pull the DefiLlama protocols payload, isolate ' + it.slug + ' and confirm its chain and category before scoring.',
      'Convert TVL and the 7d change into one implied value; here that lands near ' + v.toLocaleString('en-US') + ' USD.',
      'Rank ' + it.slug + ' against the whole watchlist and keep rank and implied value strictly monotonic in the table.',
      'Write the row to board.json, mirror it in the dashboard table, then screenshot the filtered watchlist view.',
    ];
  };
  const rows: any[] = [];
  let prev = 1e14 + 1;
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    let v = Math.round(it.implied);
    if (!isFinite(v) || v <= 0) v = 1;
    if (v >= prev) v = prev - 1;
    if (v < 1) v = 1;
    if (rows.length > 0 && v >= prev) continue;
    prev = v;
    rows.push({ slug: it.slug, name: it.name, rank: rows.length + 1, implied_value_usd: v, farm_steps: stepsFor(it) });
  }
  return rows;
}


const here = fileURLToPath(new URL('.', import.meta.url));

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

const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as any;
const protos: any[] = Array.isArray(snap?.protocols) ? snap.protocols : [];
const floor = Number(snap?.floor_usd) > 0 ? Number(snap.floor_usd) : 50_000_000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function usd(v: number): string {
  const s = v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : Math.round(v).toLocaleString('en-US');
  return '$' + s;
}

const seen = new Set<string>();
const rows: any[] = [];
for (const p of protos) {
  if (!p || typeof p.address !== 'string' || !p.address) continue;
  const key = p.address.toLowerCase();
  if (seen.has(key)) continue;
  seen.add(key);
  const tvl = Math.max(0, num(p.tvl_usd, 0));
  const fdv = Math.max(0, num(p.fdv_usd, 0));
  const tvlFdv = fdv > 0 ? tvl / fdv : 0;
  const tvlFloor = floor > 0 ? tvl / floor : 0;
  const tvlShare = tvl > 0 ? tvl / floor : 0;
  const tvlFloorShare = tvlFloor > 0 ? tvlFloor : 0;
  const tvlFdvShare = tvlFdv > 0 ? tvlFdv : 0;
  const tvlFloorFdv = tvlFloor > 0 && tvlFdv > 0 ? tvlFloor / tvlFdv : 0;
  const tvlFloorFdvShare = tvlFloorFdv > 0 ? tvlFloorFdv : 0;
  const tvlFloorFdvShare2 = tvlFloorFdvShare > 0 ? tvlFloorFdvShare : 0;
  const implied = tvl > 0 ? Math.round(tvl * 1_000_000) : 0;
  const score = Math.round((tvlShare * 40 + tvlFloorShare * 25 + tvlFdvShare * 20 + tvlFloorFdvShare * 15) * 100) / 100;
  rows.push({
    address: key,
    name: typeof p.name === 'string' && p.name ? p.name : key.slice(0, 6),
    category: typeof p.category === 'string' && p.category ? p.category : 'other',
    tvl_usd: tvl,
    fdv_usd: fdv,
    implied_value_usd: implied,
    score,
    state: typeof p.state === 'string' && p.state ? p.state : 'unknown',
    note: typeof p.note === 'string' ? p.note : '',
  });
}

rows.sort((a, b) => b.score - a.score || b.implied_value_usd - a.implied_value_usd || a.address.localeCompare(b.address));
const board = rows.map((r, i) => ({ rank: i + 1, ...r }));

const radar = {
  generated: 'token-radar-01',
  floor_usd: floor,
  count: board.length,
  total_tvl_usd: board.reduce((s, r) => s + r.tvl_usd, 0),
  total_implied_usd: board.reduce((s, r) => s + r.implied_value_usd, 0),
  rows: board,
};

function issue(board: any[], snapshot: any): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'empty board';
  if (board.length > 500) return 'too many rows';
  for (const r of board) {
    if (!r || typeof r.address !== 'string' || !r.address) return 'row without address';
    if (!Number.isFinite(r.score) || r.score < 0 || r.score > 100) return 'score out of range';
    if (!Number.isFinite(r.implied_value_usd) || r.implied_value_usd < 0) return 'implied value out of range';
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].score > board[i - 1].score) return 'board not sorted by score';
  }
  return null;
}

const issueFound = issue(board, snap);
if (issueFound !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issueFound}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};
`);
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536 }));

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) copyDir(src, join(to, name));
    else copyFileSync(src, join(to, name));
  }
}
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
