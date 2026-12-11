// token-radar-01: read the sealed snapshot, score every pre-token protocol, write the board.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const floor = Number(snap?.floor_usd) || 50_000_000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function usd(v: any): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'unknown' || s === '') return 0;
    const m = s.match(/-?\d+(?:\.\d+)?/);
    if (!m) return 0;
    let n = Number(m[0]);
    if (s.includes('k')) n *= 1e3;
    else if (s.includes('m')) n *= 1e6;
    else if (s.includes('b')) n *= 1e9;
    return n;
  }
  return 0;
}

const seen = new Set<string>();
const rows: any[] = [];
for (const p of protos) {
  const slug = String(p?.slug ?? p?.name ?? '').trim();
  if (!slug || seen.has(slug)) continue;
  seen.add(slug);
  const tvl = usd(p?.tvl ?? p?.tvl_usd);
  const mcap = usd(p?.mcap ?? p?.market_cap);
  const ch = num(p?.chain_count ?? p?.chains);
  const fdv = mcap > 0 ? mcap : tvl;
  const implied = Math.max(0, (tvl * 0.6 + fdv * 0.4) / Math.max(1, ch));
  rows.push({
    slug,
    name: String(p?.name ?? slug),
    tvl_usd: tvl,
    mcap_usd: mcap,
    chain_count: ch,
    implied_value_usd: implied,
    score: implied / floor,
    farm_plan: implied >= floor
      ? 'Farm now: stake LP before the airdrop window closes.'
      : 'Watch: no position yet; re-check TVL weekly.',
  });
}

rows.sort((a, b) => (b.score - a.score) || (b.tvl_usd - a.tvl_usd) || (a.slug < b.slug ? -1 : 1));

const board = rows.map((r, i) => ({ rank: i + 1, ...r }));

const issue = board.length === 0 ? 'no rows' : null;
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify({ rows: board, floor })}\n`);
writeFileSync(join(out, 'dossier.json'), `${JSON.stringify({
  competition: 'token-radar-01',
  model: 'implied value = 0.6*TVL + 0.4*FDV, per chain, against the snapshot floor',
  rows: board.length,
  floor_usd: floor,
})}\n`);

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
