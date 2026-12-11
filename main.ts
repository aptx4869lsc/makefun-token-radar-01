// token-radar-01 entry: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json, and copies
// dashboard/ to /output. Node 22 strip-types, stdlib only.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** --name <value> out of the arguments, or the fallback. */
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

// ---------------------------------------------------------------------------
// Snapshot parsing (tolerant: missing fields never throw).
// ---------------------------------------------------------------------------

interface Snapshot {
  protocols?: unknown;
  watchlist?: unknown;
  as_of?: string;
}

interface Protocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  mcap_usd: number | null;
  category: string;
  risk: string;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseSnapshot(raw: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { protocols: [], watchlist: [], as_of: '' };
  }
  if (typeof data !== 'object' || data === null) return { protocols: [], watchlist: [], as_of: '' };
  const snap = data as Snapshot;
  const protocols = Array.isArray(snap.protocols) ? snap.protocols : [];
  const watchlist = Array.isArray(snap.watchlist) ? snap.watchlist : [];
  const asOf = typeof snap.as_of === 'string' ? snap.as_of : '';
  const asMs = asOf ? Date.parse(asOf) : NaN;
  const asDate = Number.isFinite(asMs) ? new Date(asMs) : new Date(0);
  const out: Protocol[] = [];
  for (const p of protocols) {
    if (typeof p !== 'object' || p === null) continue;
    const obj = p as Record<string, unknown>;
    const slug = typeof obj.slug === 'string' ? obj.slug : '';
    if (!slug) continue;
    const tvl = num(obj.tvl_usd);
    if (tvl <= 0) continue; // missing tvl_usd: skip, never crash
    let age = num(obj.age_days);
    if (age <= 0 && typeof obj.listed_at === 'string') {
      const ms = Date.parse(obj.listed_at);
      if (Number.isFinite(ms)) age = Math.max(0, (asDate.getTime() - ms) / 86400000);
    }
    if (age <= 0) age = 1;
    const mcapRaw = obj.mcap_usd ?? obj.mcap ?? null;
    const mcap = mcapRaw === null || mcapRaw === undefined || mcapRaw === '' ? null : num(mcapRaw);
    out.push({
      slug,
      name: typeof obj.name === 'string' && obj.name ? obj.name : slug,
      tvl_usd: tvl,
      age_days: age,
      mcap_usd: mcap,
      category: typeof obj.category === 'string' ? obj.category : 'other',
      risk: typeof obj.risk === 'string' ? obj.risk : 'unknown',
    });
  }
  return { protocols: out, watchlist, as_of: asOf };
}

// ---------------------------------------------------------------------------
// Scoring model: implied value if the protocol's record stayed as it is.
// ---------------------------------------------------------------------------

const CAT_MULT: Record<string, number> = {
  lending: 1.35, dex: 1.25, bridge: 1.15, liquidstaking: 1.30,
  yield: 1.20, restaking: 1.40, payments: 1.10, ai: 1.45, other: 1.0,
};

function scoreToken(p: Protocol): number {
  const cat = CAT_MULT[p.category] ?? 1.0;
  const ageBoost = 1 + Math.min(0.5, Math.log10(Math.max(1, p.age_days)) * 0.12);
  const riskBoost = p.risk === 'low' ? 1.08 : p.risk === 'medium' ? 1.0 : 0.92;
  const mcapBoost = p.mcap_usd !== null && p.mcap_usd > 0 ? 1 + Math.min(0.25, Math.log10(p.mcap_usd) * 0.03) : 1.0;
  return p.tvl_usd * cat * ageBoost * riskBoost * mcapBoost;
}

function boardIssue(rows: BoardRow[], watchlist: unknown[]): string | null {
  if (rows.length < 1) return 'empty board';
  if (rows.length > 4000) return 'too many rows';
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.slug) return `row ${i} has no slug`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i} rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i} bad value`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i} not strictly less than row ${i - 1}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i} farm_steps count`;
    for (const s of r.farm_steps) {
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) return `row ${i} farm_step length`;
    }
  }
  for (const w of watchlist) {
    if (typeof w === 'string' && !seen.has(w)) return `watchlist slug ${w} missing`;
  }
  return null;
}

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: unknown } {
  const protos = snap.protocols as Protocol[];
  const scored = protos
    .map((p) => ({ p, v: scoreToken(p) }))
    .sort((a, b) => (b.v - a.v) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows: BoardRow[] = [];
  for (let i = 0; i < scored.length; i++) {
    const { p, v } = scored[i]!;
    let value = Math.max(1, Math.round(v));
    if (i > 0 && value >= rows[i - 1]!.implied_value_usd) {
      value = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    rows.push({ slug: p.slug, name: p.name, rank: i + 1, implied_value_usd: value, farm_steps: farmPlan(p, value) });
  }
  const radar = {
    as_of: snap.as_of,
    count: rows.length,
    total_value: rows.reduce((a, r) => a + r.implied_value_usd, 0),
    top: rows.slice(0, 10).map((r) => ({ slug: r.slug, name: r.name, value: r.implied_value_usd })),
    categories: Object.keys(CAT_MULT),
  };
  return { board: rows, radar };
}

function farmPlan(p: Protocol, value: number): string[] {
  const steps = [
    `Open ${p.name} (${p.slug}) on its official site and read the docs before touching funds; the record shows ${Math.round(p.tvl_usd)} USD locked, so size positions to that depth.`,
    `Bridge stablecoins to ${p.category} and supply liquidity on ${p.name} with a 30-day horizon; the implied value of ${value.toLocaleString()} USD assumes the record stays flat, so harvest fees weekly rather than chasing price.`,
    `Track ${p.slug} emissions and governance proposals; if a token is issued, the pre-token position converts at the board's implied value, so keep the position through the snapshot window.`,
    `Diversify across ${p.risk} risk protocols; ${p.name} is one name on a 100-row board, so cap exposure at 10 percent and rebalance monthly.`,
  ];
  if (p.mcap_usd !== null && p.mcap_usd > 0) {
    steps.push(`Note the ${Math.round(p.mcap_usd).toLocaleString()} USD market cap: if a token launches above that floor the board's implied value is conservative, so take profits in tranches rather than all at once.`);
  }
  if (p.age_days > 365) {
    steps.push(`${p.name} has been live ${Math.round(p.age_days)} days, long enough for the record to be stable; that longevity is why the model weights it, so treat a sudden TVL drop as a de-rate signal, not noise.`);
  }
  return steps;
}

// ---------------------------------------------------------------------------
// data.js for the static dashboard.
// ---------------------------------------------------------------------------

function dataScript(radar: unknown): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot.watchlist);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    try {
      if (statSync(src).isDirectory()) {
        copyFiles(src, join(to, name));
      } else {
        copyFileSync(src, join(to, name));
        copied.push(name);
      }
    } catch {
      // skip unreadable entries
    }
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));

process.stdout.write(`token radar: ${board.length} rows, ${radar.total_value} USD implied\n`);
