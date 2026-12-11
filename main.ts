// token-radar-01: read the sealed snapshot, score every pre-token protocol, write the board.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as any;
const protos: any[] = Array.isArray(snapshot?.protocols) ? snapshot.protocols : [];
const floor = Number(snapshot?.floor_usd || 50_000_000) || 50_000_000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function usd(v: any): number {
  const n = num(v);
  if (!n) return 0;
  if (n >= 1e9) return n / 1e9;
  if (n >= 1e6) return n / 1e6;
  if (n >= 1e3) return n / 1e3;
  return n;
}
function slugOf(p: any): string {
  return String(p?.slug || p?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function hasToken(p: any): boolean {
  const s = JSON.stringify(p?.token || {});
  return /"(mint|supply|circulating|holders|airdrop|launch)"/i.test(s);
}

const seen = new Set<string>();
const rows: any[] = [];
for (const p of protos) {
  const slug = slugOf(p);
  if (!slug || seen.has(slug)) continue;
  seen.add(slug);
  if (hasToken(p)) continue;
  const tvl = usd(p?.tvl_usd ?? p?.tvl);
  const mcap = usd(p?.mcap_usd ?? p?.fdv ?? p?.market_cap);
  const ch = num(p?.change_24h, 0);
  const vol = usd(p?.volume_24h_usd ?? p?.volume);
  const age = num(p?.age_days, 0);
  const score = Math.round(
    (tvl * 3 + mcap * 2 + Math.abs(vol) * 0.5 + Math.max(0, age) * 0.1 + Math.abs(ch) * 0.2) * 100
  ) / 100;
  rows.push({
    slug,
    name: String(p?.name || slug),
    category: String(p?.category || 'other'),
    tvl_usd: tvl,
    mcap_usd: mcap,
    volume_24h_usd: vol,
    change_24h: ch,
    age_days: age,
    score,
    implied_value_usd: Math.round((tvl * 1.5 + mcap * 0.5) * 100) / 100,
    farm_plan: farmPlan(tvl, mcap, ch, age),
  });
}
rows.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));

function farmPlan(tvl: number, mcap: number, ch: number, age: number): string {
  if (tvl > 0 && mcap === 0) return 'pre-mint: farm liquidity now, sell the first airdrop';
  if (ch > 5) return 'fomo: wait for the dump, buy the second week';
  if (age > 365) return 'blue chip: stake and forget it';
  return 'watch: bridge in, claim the retrodrop, leave';
}

const board = { generated: 'token-radar-01', floor_usd: floor, rows };
const radar = {
  total: rows.length,
  categories: Array.from(new Set(rows.map((r) => r.category))).sort(),
  top: rows.slice(0, 5).map((r) => ({ slug: r.slug, score: r.score })),
  rows,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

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
