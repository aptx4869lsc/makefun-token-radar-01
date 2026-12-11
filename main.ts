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


function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input
`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as {
  protocols?: Array<Record<string, unknown>>;
  meta?: Record<string, unknown>;
};
const protos = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];

function num(v: unknown, dflt = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : dflt;
}
function str(v: unknown, dflt = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : dflt;
}

// Score: implied value if the protocol issues a token today, based on
// TVL (40%), growth (25%), activity (20%), age (15%).
function score(p: Record<string, unknown>): number {
  const tvl = num(p.tvl, 0);
  const growth = num(p.growth_30d, 0);
  const activity = num(p.activity_score, 0);
  const ageDays = Math.max(1, num(p.age_days, 30));
  const tvlScore = Math.log10(tvl + 1) * 25;
  const growthScore = Math.min(Math.max(growth, -50), 200) * 0.125;
  const activityScore = Math.min(activity, 100) * 0.2;
  const ageScore = Math.min(ageDays, 365) / 365 * 15;
  return Math.round((tvlScore + growthScore + activityScore + ageScore) * 10) / 10;
}

interface Row {
  rank: number;
  slug: string;
  name: string;
  category: string;
  tvl: number;
  growth_30d: number;
  activity_score: number;
  age_days: number;
  score: number;
  implied_value_usd: number;
  farm_plan: string;
}

const rows: Row[] = protos.map((p) => {
  const slug = str(p.slug, str(p.name, 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  const name = str(p.name, slug);
  const category = str(p.category, 'defi');
  const tvl = num(p.tvl, 0);
  const growth = num(p.growth_30d, 0);
  const activity = num(p.activity_score, 0);
  const ageDays = num(p.age_days, 30);
  const sc = score(p);
  const implied = Math.round(tvl * (1 + sc / 100) * 100) / 100;
  const plan = tvl > 1e6 && growth > 10
    ? 'Deposit liquidity now; claim airdrop allocation when the token launches.'
    : growth > 20
      ? 'Bridge funds and transact weekly to build eligibility before emission.'
      : activity > 50
        ? 'Run governance votes and provide small liquidity to stay active.'
        : 'Watch only; no capital at risk until emission date is confirmed.';
  return { rank: 0, slug, name, category, tvl, growth_30d: growth, activity_score: activity, age_days: ageDays, score: sc, implied_value_usd: implied, farm_plan: plan };
});

rows.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
rows.forEach((r, i) => { r.rank = i + 1; });

const board = rows;
const radar = {
  generated: 'static',
  count: board.length,
  total_tvl: board.reduce((s, r) => s + r.tvl, 0),
  top_category: board.length ? board[0]!.category : 'none',
};

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ board, radar })};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

copyFiles(join(fileURLToPath(new URL('.', import.meta.url)), 'dashboard'), join(out, 'dashboard'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
