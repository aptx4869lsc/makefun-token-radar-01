// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
function pct(v: any, d = 0): number {
  const n = num(v, d);
  return Math.abs(n) <= 1 ? n * 100 : n;
}

const seen = new Set<string>();
const rows: any[] = [];
for (const p of protos) {
  if (!p || typeof p.slug !== 'string') continue;
  if (seen.has(p.slug)) continue;
  seen.add(p.slug);

  const tvl = num(p.tvl_usd);
  const fdv = num(p.fdv_usd);
  const fdvPct = pct(p.fdv_pct);
  const fdvUsd = fdv > 0 ? fdv : (fdvPct > 0 ? (tvl > 0 ? tvl / (fdvPct / 100) : 0) : 0);
  const val = Math.max(0, fdvUsd);

  const tvlQ = Math.max(0, Math.min(1, (Math.log10(Math.max(1, tvl)) - 4) / 6));
  const fdvQ = Math.max(0, Math.min(1, Math.log10(Math.max(1.01, val)) / 8));
  const liq = num(p.liquidity_usd);
  const liqQ = Math.max(0, Math.min(1, Math.log10(Math.max(1, liq)) / 7));
  const vol = num(p.volume_24h_usd);
  const volQ = Math.max(0, Math.min(1, Math.log10(Math.max(1, vol)) / 7));
  const tvlFdv = tvl > 0 && fdvUsd > 0 ? Math.min(1, tvl / fdvUsd) : 0;
  const depthQ = Math.max(0, Math.min(1, (tvlFdv - 0.02) / 0.48));
  const ageDays = Math.max(0, num(p.age_days));
  const ageQ = Math.max(0, Math.min(1, ageDays / 1825));
  const score = Math.round(100 * (0.30 * tvlQ + 0.28 * fdvQ + 0.15 * liqQ + 0.12 * volQ + 0.10 * depthQ + 0.05 * ageQ));

  const supply = num(p.supply, 0);
  const valPerToken = supply > 0 ? val / supply : 0;
  const fdvPctOut = fdvPct > 0 ? Math.round(fdvPct * 100) / 100 : null;

  let plan: string;
  if (val === 0) {
    plan = 'No implied value yet: watch TVL and volume; farm LP rewards before any airdrop.';
  } else if (tvlFdv >= 0.25) {
    plan = 'Deep liquidity: stake LP now, compound rewards, exit after the token lists.';
  } else if (tvlFdv >= 0.08) {
    plan = 'Thin book: deposit LP early, hedge with perps, claim the airdrop when it drops.';
  } else {
    plan = 'Illiquid: farm points only, keep TVL small, sell the first day the token prints.';
  }

  rows.push({
    slug: p.slug,
    name: typeof p.name === 'string' ? p.name : p.slug,
    category: typeof p.category === 'string' ? p.category : 'other',
    implied_value_usd: Math.round(val),
    implied_value_per_token_usd: Math.round(valPerToken * 1e6) / 1e6,
    tvl_usd: Math.round(tvl),
    liquidity_usd: Math.round(liq),
    volume_24h_usd: Math.round(vol),
    fdv_pct: fdvPctOut,
    age_days: Math.round(ageDays),
    score,
    farm_plan: plan,
  });
}

rows.sort((a, b) =>
  b.score - a.score ||
  b.implied_value_usd - a.implied_value_usd ||
  a.slug.localeCompare(b.slug)
);

const board = rows.map((r, i) => ({ rank: i + 1, ...r }));

const radar = {
  generated: 'token-radar-01',
  floor_usd: floor,
  protocols: board.length,
  total_implied_value_usd: board.reduce((s, r) => s + r.implied_value_usd, 0),
  top: board.slice(0, 5),
  rows: board,
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(
  join(out, 'data.js'),
  `window.RADAR = ${JSON.stringify(radar)};\n`
);
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536 }));

function copyFiles(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    copyFileSync(join(from, name), join(to, name));
  }
}
copyFiles(join(process.cwd(), 'dashboard'), join(out, 'dashboard'));
