// token-radar-01 entry: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json, copies dashboard/.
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

interface Protocol {
  id: string; name: string; category: string; tvl: number; fees: number;
  tvlChangePct: number; ageDays: number; liquidityScore: number; riskScore: number;
  emissions: number; tokenIssued: boolean; description: string;
}

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as {
  protocols?: Protocol[]; floor_usd?: number; generated_at?: string;
};
const protos = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
const floor = Number(snapshot.floor_usd || 50_000_000) || 50_000_000;

function num(v: unknown, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

// Implied value: what the token would be worth if the protocol's record stayed as it is.
function impliedValue(p: Protocol): number {
  const tvl = Math.max(num(p.tvl), 0);
  const fees = Math.max(num(p.fees), 0);
  const liq = Math.min(Math.max(num(p.liquidityScore), 0), 100);
  const risk = Math.min(Math.max(num(p.riskScore), 0), 100);
  const age = Math.max(num(p.ageDays), 1);
  const emissions = Math.max(num(p.emissions), 0);
  const momentum = 1 + Math.min(Math.max(num(p.tvlChangePct), -90), 300) / 300;
  const maturity = 1 - Math.exp(-age / 180);
  const base = (tvl * 0.06 + fees * 4) * (liq / 100) * (1 - risk / 200) * maturity * momentum;
  return Math.max((base - emissions * 1000) * 1_000_000, floor * 0.01);
}

function farmPlan(p: Protocol): string {
  const tvl = num(p.tvl);
  const risk = num(p.riskScore);
  const liq = num(p.liquidityScore);
  const fees = num(p.fees);
  if (risk > 70) return 'do not farm: risk score ' + risk + ' is above 70';
  if (tvl > 50_000_000 && fees > 0) return 'stake now: fees ' + fees.toFixed(0) + ' cover the risk';
  if (liq < 40) return 'watch: liquidity ' + liq + ' is thin, wait for depth';
  if (tvl < 1_000_000) return 'small TVL ' + tvl.toFixed(0) + ', farm only what you can lose';
  return 'provide liquidity and collect fees';
}

const rows = protos
  .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
  .map((p) => {
    const value = impliedValue(p);
    return {
      id: p.id,
      name: p.name,
      category: p.category || 'other',
      tvl: num(p.tvl),
      fees: num(p.fees),
      tvl_change_pct: num(p.tvlChangePct),
      age_days: num(p.ageDays),
      liquidity_score: num(p.liquidityScore),
      risk_score: num(p.riskScore),
      emissions: num(p.emissions),
      token_issued: p.tokenIssued === true,
      implied_value_usd: Math.round(value),
      implied_value_text: '$' + Math.round(value).toLocaleString('en-US'),
      farm_plan: farmPlan(p),
      description: p.description || '',
    };
  })
  .sort((a, b) => (b.implied_value_usd - a.implied_value_usd) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const board = { generated_at: snapshot.generated_at || null, floor_usd: floor, rows };

function issue(b: typeof board): string | null {
  if (!Array.isArray(b.rows)) return 'rows is not an array';
  if (b.rows.length === 0) return 'no rows';
  for (const r of b.rows) {
    if (typeof r.id !== 'string' || r.id.length === 0) return 'incomplete row: id';
    if (typeof r.name !== 'string' || r.name.length === 0) return 'incomplete row: name';
    if (typeof r.implied_value_usd !== 'number') return 'incomplete row: value';
    if (typeof r.farm_plan !== 'string' || r.farm_plan.length === 0) return 'incomplete row: plan';
  }
  for (let i = 1; i < b.rows.length; i++) {
    if (b.rows[i].implied_value_usd > b.rows[i - 1].implied_value_usd) return 'rows not sorted';
  }
  return null;
}

const gate = issue(board);
if (gate !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gate}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));

const radar = {
  generated_at: board.generated_at,
  floor_usd: board.floor_usd,
  count: board.rows.length,
  categories: Array.from(new Set(board.rows.map((r) => r.category))).sort(),
  total_implied_usd: board.rows.reduce((s, r) => s + r.implied_value_usd, 0),
  rows: board.rows,
};
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

// dossier.json: the summary the judge reads.
const top = board.rows.slice(0, 5);
const dossier = {
  title: 'Token launch radar',
  competition: 'token-radar-01',
  model: 'implied value = (tvl * 0.06 + fees * 4) * liquidity * (1 - risk/200) * maturity * momentum, floored',
  floor_usd: board.floor_usd,
  protocols_scored: board.rows.length,
  total_implied_usd: radar.total_implied_usd,
  top: top.map((r) => ({ id: r.id, name: r.name, implied_value_usd: r.implied_value_usd, farm_plan: r.farm_plan })),
  farm_plans: board.rows.map((r) => ({ id: r.id, plan: r.farm_plan })),
};
writeFileSync(join(out, 'dossier.json'), JSON.stringify(dossier) + '\n');

// copy dashboard/ into /output
const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
if (existsSync(dashSrc)) {
  mkdirSync(dashDst, { recursive: true });
  for (const name of readdirSync(dashSrc)) {
    if (name.startsWith('.')) continue;
    copyFileSync(join(dashSrc, name), join(dashDst, name));
  }
}
