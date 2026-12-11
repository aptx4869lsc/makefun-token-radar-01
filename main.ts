// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as any;
const protos: any[] = Array.isArray(snap?.protocols) ? snap.protocols : [];
const floor = Number(snap?.floor_usd ?? 50_000_000) || 50_000_000;

function num(v: any, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray(snapshot?.protocols) ? snapshot.protocols : [];
  const floor = Number(snapshot?.floor_usd ?? 50_000_000) || 50_000_000;
  const seen: Record<string, boolean> = {};
  const items: any[] = [];
  for (const p of protos) {
    if (!p || typeof p.slug !== 'string' || !p.slug) continue;
    if (seen[p.slug]) continue;
    seen[p.slug] = true;
    const tvl = num(p.tvl_usd, 0);
    const fdv = num(p.fdv_usd, 0);
    const tvl24 = num(p.tvl_24h_usd, 0);
    const vol24 = num(p.volume_24h_usd, 0);
    const st = num(p.staking_apr, 0);
    const tvlRatio = floor > 0 ? tvl / floor : 0;
    const momentum = tvl24 > 0 ? Math.min(tvl24 / Math.max(tvl, 1), 4) : 0;
    const activity = vol24 > 0 ? Math.min(vol24 / Math.max(tvl, 1), 4) : 0;
    const staking = st > 0 ? Math.min(st / 100, 1) : 0;
    const implied = tvlRatio * (1 + 0.35 * momentum + 0.25 * activity + 0.2 * staking);
    items.push({
      slug: p.slug,
      name: typeof p.name === 'string' ? p.name : p.slug,
      category: typeof p.category === 'string' ? p.category : 'other',
      tvl_usd: tvl,
      implied_value_usd: Math.round(implied * 100) / 100,
      implied_multiple: Math.round(implied * 100) / 100,
      momentum: Math.round(momentum * 1000) / 1000,
      activity: Math.round(activity * 1000) / 1000,
      staking: Math.round(staking * 1000) / 1000,
      score: Math.round((implied + momentum + activity + staking) * 100) / 100,
      farm_plan: planFor(p, implied, momentum, activity, staking),
    });
  }
  items.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
  return items;
}

function planFor(p: any, implied: number, momentum: number, activity: number, staking: number): string {
  const slug = String(p.slug ?? '').toLowerCase();
  if (momentum >= 0.5 && activity >= 0.25) {
    return `Ride the wave: stake now, harvest the airdrop, exit before the crowd.`;
  }
  if (activity >= 0.4 && staking < 0.2) {
    return `Trade the volume, farm the points, wait for the emission.`;
  }
  if (staking >= 0.3) {
    return `Lock the position, compound the yield, ignore the noise.`;
  }
  if (implied >= 2) {
    return `Accumulate quietly, bridge the liquidity, watch the floor.`;
  }
  return `Skip it: thin volume, thin yield, thin story.`;
}

const board = canonicalRows(snap);
const radar = {
  generated_from: 'snapshot.json',
  floor_usd: floor,
  protocols: board.length,
  categories: Array.from(new Set(board.map((r) => r.category))).sort(),
  total_implied_usd: Math.round(board.reduce((s, r) => s + r.implied_value_usd, 0) * 100) / 100,
  rows: board,
};

mkdirSync(out, { recursive: true });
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

copyFiles(join(process.cwd(), 'dashboard'), join(out, 'dashboard'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536 }));
