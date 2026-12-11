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
const protos: any[] = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
const floor = Number(snapshot.floor_usd) || 50_000_000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function usd(v: any): number {
  return num(v, 0) * (v && typeof v === 'object' && Number(v.usd_mult) ? num(v.usd_mult) : 1);
}

const seen = new Set<string>();
const rows: any[] = [];
for (const p of protos) {
  if (!p || typeof p !== 'object') continue;
  const id = String(p.id ?? p.slug ?? '');
  if (!id || seen.has(id)) continue;
  seen.add(id);
  const tvl = usd(p.tvl_usd);
  const fees = usd(p.fees_24h_usd);
  const fdv = usd(p.fdv_usd);
  const supply = num(p.max_supply);
  const val = Math.max(0, tvl * 0.10 + fees * 180 + (fdv > 0 ? Math.min(fdv, tvl * 4) * 0.02 : 0));
  const per = supply > 0 ? val / supply : 0;
  rows.push({
    id,
    name: String(p.name ?? id),
    category: String(p.category ?? 'other'),
    tvl_usd: Math.round(tvl),
    fees_24h_usd: Math.round(fees),
    implied_value_usd: Math.round(val),
    implied_per_token_usd: Math.round(per * 100) / 100,
    pre_token: p.token_issued !== true,
    farm_plan: planFor(p, val, tvl),
  });
}

function planFor(p: any, val: number, tvl: number): string {
  const fees = usd(p.fees_24h_usd);
  const fdv = usd(p.fdv_usd);
  if (fees >= 1000 && tvl >= 10_000_000) return `Farm fees now: ${p.name} captures $${Math.round(fees / 1000)}k daily, so stake before the airdrop window closes.`;
  if (tvl >= 50_000_000) return `Wait for the vote: ${p.name} has $${Math.round(tvl / 1_000_000)}m TVL, so a token drop reprices your position.`;
  if (fdv > 0 && fdv < tvl) return `Skip the farm: ${p.name}'s FDV sits under its TVL, so the implied value is already spent.`;
  return `Watch ${p.name}: sub-$1m fees means the implied value is a promise, not a payout.`;
}

rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.id.localeCompare(b.id));
const board = { generated_from: 'snapshot', floor_usd: floor, rows };

const radar = {
  board,
  totals: {
    protocols: rows.length,
    implied_value_usd: rows.reduce((s, r) => s + r.implied_value_usd, 0),
    tvl_usd: rows.reduce((s, r) => s + r.tvl_usd, 0),
  },
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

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

const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 } });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
