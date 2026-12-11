// token-radar-01: reads /input/snapshot.json, scores pre-token protocols, writes
// /output/board.json, /output/data.js, /output/dossier.json, copies dashboard/.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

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

const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as {
  protocols?: Array<Record<string, unknown>>;
};
const protos = Array.isArray(snap.protocols) ? snap.protocols : [];

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : d;
}
function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d;
}

const rows = protos
  .filter((p) => {
    const t = String(p.token ?? '').toLowerCase();
    return t !== 'true' && t !== '1' && t !== 'yes' && t !== 'live';
  })
  .map((p, i) => {
    const tvl = num(p.tvl, 0);
    const fdv = num(p.fdv, 0);
    const tvlD = num(p.tvl_30d, tvl);
    const users = num(p.users, 0);
    const fee = num(p.fee_30d, 0);
    const age = num(p.age_days, 30);
    const tvlScore = Math.log10(tvl + 10) / 5;
    const growth = tvl > 0 ? Math.min(1, Math.max(0, (tvlD - tvl) / (tvl + 10))) : 0;
    const userScore = Math.log10(users + 1) / 4;
    const feeScore = Math.log10(fee + 1) / 4;
    const ageScore = Math.min(1, age / 365);
    const implied = tvl * 0.25 + fdv * 0.15 + fee * 0.6;
    const score = 100 * (0.35 * tvlScore + 0.25 * growth + 0.15 * userScore + 0.15 * feeScore + 0.1 * ageScore);
    const cat = str(p.category, 'other').toLowerCase();
    const plan: string[] = [];
    if (growth > 0.1) plan.push('Deposit before the announcement window opens');
    if (fee > 0) plan.push('Stake to capture the fee switch when it activates');
    if (users > 1000) plan.push('Refer three wallets to farm the points multiplier');
    if (plan.length === 0) plan.push('Watch TVL for two consecutive weeks before committing');
    return {
      rank: 0,
      name: str(p.name, `protocol-${i}`),
      category: cat,
      tvl,
      fdv,
      implied_value_usd: Math.round(implied),
      score: Math.round(score * 10) / 10,
      growth_30d: Math.round(growth * 1000) / 10,
      farm_plan: plan,
      model_inputs: { tvl, fdv, tvl_30d: tvlD, users, fee_30d: fee, age_days: age },
    };
  })
  .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

rows.forEach((r, i) => { r.rank = i + 1; });

const radar = {
  generated: 'token-radar-01',
  count: rows.length,
  total_implied: rows.reduce((s, r) => s + r.implied_value_usd, 0),
  rows,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

function copyDir(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) copyFileSync(src, join(to, name));
  }
}
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
