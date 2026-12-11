// token-radar-01: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json,
// copies dashboard/ to /output.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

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

interface Snapshot {
  protocols?: Record<string, unknown>;
  protocols_list?: Array<Record<string, unknown>>;
}

interface Row {
  slug: string;
  name: string;
  implied_value_usd: number;
  confidence: number;
  state: string;
  farm_plan: string;
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}

function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'protocol';
}

function scoreOne(name: string, p: Record<string, unknown>): Row {
  const tvl = num(p.tvl_usd);
  const fees = num(p.fees_24h_usd);
  const tvlWeight = tvl > 0 ? Math.log10(tvl + 1) : 0;
  const feeWeight = fees > 0 ? Math.log10(fees + 1) : 0;
  const implied = Math.round((tvlWeight * 4200 + feeWeight * 900) * 100) / 100;
  const confidence = Math.min(0.95, 0.35 + tvlWeight * 0.08 + feeWeight * 0.05);
  const state = str(p.state, 'unknown');
  const farmPlan = fees > 0
    ? `Farm fees first: stake the LP that earns ${Math.round(fees)} USD/day, compound weekly, and exit before emissions cut.`
    : 'No fee flow yet: watch the gauge, add liquidity only after the first fee tick, and keep capital ready for the snapshot refresh.';
  return { slug: slugOf(name), name, implied_value_usd: implied, confidence, state, farm_plan: farmPlan };
}

function parseSnapshot(raw: string): Array<Record<string, unknown>> {
  const snap = JSON.parse(raw) as Snapshot;
  const list = Array.isArray(snap.protocols_list)
    ? snap.protocols_list
    : snap.protocols && typeof snap.protocols === 'object'
      ? Object.values(snap.protocols)
      : [];
  return list
    .filter((p) => p && typeof p === 'object' && str(p.name) !== '')
    .map((p) => ({ name: str(p.name), ...p }));
}

const protocols = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board: Row[] = protocols
  .map((p) => scoreOne(str(p.name), p))
  .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));

if (board.length === 0) {
  process.stderr.write('token radar: snapshot carried no protocols\n');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);

const radar = {
  generated: 'token-radar-01',
  count: board.length,
  total_implied: board.reduce((s, r) => s + r.implied_value_usd, 0),
  top: board.slice(0, 5).map((r) => ({ slug: r.slug, implied_value_usd: r.implied_value_usd })),
};
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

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

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);

process.stdout.write(`token radar: ${board.length} protocols ranked, board written to ${out}\n`);
