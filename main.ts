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

// ---- snapshot parsing ---------------------------------------------------

interface Protocol {
  name?: string;
  symbol?: string;
  tvlUsd?: number;
  fdvUsd?: number;
  fdv?: number;
  volume24hUsd?: number;
  volume?: number;
  feeUsd24h?: number;
  fees24h?: number;
  revenueUsd24h?: number;
  revenue24h?: number;
  incentivesUsd24h?: number;
  emissions?: number;
  emissionsUsd24h?: number;
  tvlChange7d?: number;
  tvlChange30d?: number;
  stakingApr?: number;
  apr?: number;
  liquidityUsd?: number;
  holders?: number;
  transactions?: number;
  txCount?: number;
  activeUsers?: number;
  users?: number;
  githubStars?: number;
  githubCommits?: number;
  commitCount?: number;
  contributors?: number;
  ageDays?: number;
  ageMonths?: number;
  launchAgeDays?: number;
  launchedAt?: string;
  category?: string;
  chain?: string;
  tokenLaunched?: boolean;
  hasToken?: boolean;
  token?: boolean;
  description?: string;
  tags?: string[];
}

interface Snapshot {
  protocols?: Protocol[];
  protocolsList?: Protocol[];
  data?: { protocols?: Protocol[] };
  timestamp?: string;
  generatedAt?: string;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  const list = parsed.protocols ?? parsed.protocolsList ?? parsed.data?.protocols ?? [];
  return { protocols: Array.isArray(list) ? list : [] };
}

function hasToken(p: Protocol): boolean {
  return p.tokenLaunched === true || p.hasToken === true || p.token === true;
}

// ---- scoring model ------------------------------------------------------

function pick(p: Protocol, keys: string[]): number {
  for (const k of keys) {
    const v = (p as unknown as Record<string, unknown>)[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return num(v);
  }
  return 0;
}

function impliedValue(p: Protocol): number {
  const tvl = pick(p, ['tvlUsd', 'tvl', 'totalValueLockedUsd']);
  const fdv = pick(p, ['fdvUsd', 'fdv', 'fullyDilutedValueUsd']);
  const fees = pick(p, ['feeUsd24h', 'fees24h', 'revenueUsd24h', 'revenue24h', 'feesUsd']);
  const incentives = pick(p, ['incentivesUsd24h', 'incentives', 'emissionsUsd24h', 'emissions']);
  const annualizedFees = fees * 365;
  const annualizedIncentives = incentives * 365;
  let value = tvl;
  if (fdv > 0) value = Math.max(value, fdv);
  if (annualizedFees > 0) {
    const feeMultiple = Math.min(20, Math.max(1, annualizedFees / Math.max(1, tvl)));
    value = Math.max(value, tvl * (0.5 + 0.05 * feeMultiple));
  }
  if (annualizedIncentives > 0) {
    const incentiveDrag = Math.min(0.4, annualizedIncentives / Math.max(1, annualizedFees + annualizedIncentives));
    value *= (1 - incentiveDrag);
  }
  return Math.round(value);
}

function confidence(p: Protocol): number {
  const tvl = pick(p, ['tvlUsd', 'tvl']);
  const fees = pick(p, ['feeUsd24h', 'fees24h', 'revenueUsd24h', 'revenue24h']);
  const holders = pick(p, ['holders', 'holderCount']);
  const tx = pick(p, ['transactions', 'txCount', 'txs24h']);
  const age = pick(p, ['ageDays', 'launchAgeDays'], []);
  let score = 0.25;
  if (tvl > 0) score += 0.2;
  if (tvl >= 1_000_000) score += 0.1;
  if (fees > 0) score += 0.15;
  if (holders > 0) score += 0.1;
  if (tx > 0) score += 0.1;
  if (age > 30) score += 0.1;
  return Math.min(0.99, score);
}

function farmPlan(p: Protocol): string {
  const tvl = pick(p, ['tvlUsd', 'tvl']);
  const fees = pick(p, ['feeUsd24h', 'fees24h', 'revenueUsd24h', 'revenue24h']);
  const incentives = pick(p, ['incentivesUsd24h', 'incentives', 'emissionsUsd24h', 'emissions']);
  const apr = pick(p, ['stakingApr', 'apr']);
  const cat = String(p.category ?? '').toLowerCase();
  const parts: string[] = [];
  if (fees > 0 && incentives <= fees) {
    parts.push('Deposit now and stake to capture fee yield before any token airdrop.');
  } else if (incentives > fees && incentives > 0) {
    parts.push('Farm the emissions now, exit before emissions halve.');
  } else if (tvl >= 1_000_000) {
    parts.push('Wait for the token announcement, then claim the likely retroactive airdrop.');
  } else if (apr > 0) {
    parts.push('Stake for the ' + Math.round(apr) + '% APR while the position is still pre-token.');
  } else {
    parts.push('Watch only: no fee or emission signal yet.');
  }
  if (cat.includes('lending') || cat.includes('liquid')) parts.push('Supply the deepest asset and borrow against it to keep exposure.');
  if (cat.includes('dex') || cat.includes('swap')) parts.push('Provide liquidity on the most active pool.');
  if (cat.includes('bridge')) parts.push('Bridge volume through it to farm the bridge rewards.');
  return parts.join(' ');
}

function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const rows: BoardRow[] = (snapshot.protocols ?? [])
    .filter((p) => !hasToken(p))
    .map((p) => {
      const name = String(p.name ?? p.symbol ?? 'unknown').trim() || 'unknown';
      const implied = impliedValue(p);
      return {
        name,
        symbol: String(p.symbol ?? '').trim(),
        impliedUsd: implied,
        confidence: confidence(p),
        category: String(p.category ?? '').trim(),
        chain: String(p.chain ?? '').trim(),
        tvlUsd: pick(p, ['tvlUsd', 'tvl']),
        plan: farmPlan(p),
      };
    })
    .sort((a, b) => b.impliedUsd - a.impliedUsd || a.name.localeCompare(b.name));

  const board: BoardRow[] = rows.map((r, i) => ({ rank: i + 1, ...r }));

  const watchlist = (snapshot.protocols ?? [])
    .filter((p) => !hasToken(p))
    .map((p) => {
      const tvl = pick(p, ['tvlUsd', 'tvl']);
      const fees = pick(p, ['feeUsd24h', 'fees24h', 'revenueUsd24h', 'revenue24h']);
      const holders = pick(p, ['holders']);
      const score = (tvl > 0 ? 1 : 0) + (fees > 0 ? 1 : 0) + (holders > 0 ? 1 : 0);
      return {
        name: String(p.name ?? p.symbol ?? 'unknown').trim() || 'unknown',
        signal: score >= 3 ? 'strong' : score === 2 ? 'watch' : 'early',
        why: score >= 3 ? 'TVL, fees and holders all present.' : 'Partial signal; re-check weekly.',
      };
    })
    .sort((a, b) => (a.signal === 'strong' ? -1 : 1) - (b.signal === 'strong' ? -1 : 1) || a.name.localeCompare(b.name))
    .slice(0, 8);

  const radar: RadarData = {
    model: {
      description: 'Implied value = max(TVL, FDV) scaled by annualized fee yield, discounted by emission drag; confidence blends TVL, fees, holders, activity and age.',
    },
    watchlist,
    rows: board,
  };
  return { board, radar };
}

interface BoardRow {
  rank: number;
  name: string;
  symbol?: string;
  impliedUsd: number;
  confidence: number;
  category?: string;
  chain?: string;
  tvlUsd?: number;
  plan: string;
}

interface RadarData {
  model: { description: string };
  watchlist: { name: string; signal: string; why: string }[];
  rows: BoardRow[];
}

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!board.length) return 'empty board: no pre-token protocols scored';
  const src = (snapshot.protocols ?? []).filter((p) => !hasToken(p)).length;
  if (board.length !== src) return 'board row count does not match pre-token protocol count';
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `row ${i + 1} rank mismatch`;
    if (!r.name) return `row ${i + 1} missing name`;
    if (!Number.isFinite(r.impliedUsd)) return `row ${i + 1} missing implied value`;
    if (!Number.isFinite(r.confidence)) return `row ${i + 1} missing confidence`;
    if (!r.plan) return `row ${i + 1} missing farm plan`;
  }
  return null;
}

function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---- main ---------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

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

const dossier = buildDossier(join(here, 'dashboard'), { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);
