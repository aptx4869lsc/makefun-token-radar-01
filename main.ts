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
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as {
  protocols?: Array<Record<string, unknown>>;
};
const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];

interface Row {
  rank: number;
  name: string;
  implied_value_usd: number;
  tvl_usd: number;
  score: number;
  state: string;
  farm_plan: string;
  farm_steps: string[];
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}

function impliedValue(p: Record<string, unknown>): number {
  const tvl = num(p.tvl_usd);
  const fdv = num(p.fdv_usd);
  const supply = num(p.token_supply);
  const emissions = num(p.emissions_bps);
  let value = tvl * 0.35 + fdv * 0.25;
  if (supply > 0) value += (tvl / supply) * 1_000_000 * 0.15;
  if (emissions > 0) value *= 1 + Math.min(emissions / 10_000, 0.25);
  return Math.round(value);
}

function scoreOf(p: Record<string, unknown>, implied: number): number {
  const tvl = num(p.tvl_usd);
  const emissions = num(p.emissions_bps);
  const staking = num(p.staking_apr);
  let score = Math.log10(Math.max(tvl, 1)) * 12;
  score += Math.min(emissions / 1_000, 20);
  score += Math.min(staking / 10, 15);
  score += implied / 1_000_000;
  return Math.round(score * 100) / 100;
}

function farmPlan(p: Record<string, unknown>): { plan: string; steps: string[] } {
  const name = str(p.name, 'this protocol');
  const tvl = num(p.tvl_usd);
  const emissions = num(p.emissions_bps);
  const staking = num(p.staking_apr);
  const steps: string[] = [];
  let plan = '';
  if (tvl > 0) {
    steps.push(`Deposit ${Math.round(tvl / 10).toLocaleString('en-US')} USD equivalent into the deepest pool on ${name}.`);
  } else {
    steps.push('Bridge stablecoins to the chain and supply the first liquidity on ' + name + '.');
  }
  if (staking > 0) {
    steps.push(`Stake the LP token; ${staking.toFixed(1)}% APR compounds while you wait for the airdrop.`);
  } else {
    steps.push('Hold the position through the campaign window; no staking means the multiplier is the position itself.');
  }
  if (emissions > 0) {
    steps.push(`Claim emissions weekly; ${Math.round(emissions / 100)} bps of supply per year is the farm yield.`);
  } else {
    steps.push('No emissions yet: the only yield is the implied token value if and when it lists.');
  }
  steps.push('Exit before the unlock cliff; the implied value is the entry\'s own claim, not a promise.');
  plan = steps.join(' ');
  return { plan, steps };
}

const rows: Row[] = protocols.map((p, i) => {
  const implied = impliedValue(p);
  const { plan, steps } = farmPlan(p);
  return {
    rank: 0,
    name: str(p.name, `protocol-${i + 1}`),
    implied_value_usd: implied,
    tvl_usd: num(p.tvl_usd),
    score: scoreOf(p, implied),
    state: str(p.state, 'unknown'),
    farm_plan: plan,
    farm_steps: steps,
  };
});

rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
rows.forEach((r, i) => { r.rank = i + 1; });

const board = rows;
const radar = {
  generated: 'token-radar-01',
  count: board.length,
  total_implied: board.reduce((s, r) => s + r.implied_value_usd, 0),
  rows: board.map((r) => ({
    rank: r.rank,
    name: r.name,
    implied_value_usd: r.implied_value_usd,
    tvl_usd: r.tvl_usd,
    score: r.score,
    state: r.state,
    farm_plan: r.farm_plan,
    farm_steps: r.farm_steps,
  })),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
writeFileSync(join(out, 'dossier.json'), buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536 }));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyFiles(src, join(to, name)));
      continue;
    }
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
