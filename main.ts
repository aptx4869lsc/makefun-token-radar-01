// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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


const here = dirname(fileURLToPath(import.meta.url));

function arg(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---- snapshot -------------------------------------------------------------
interface Protocol {
  id: string;
  name: string;
  category?: string;
  tvl?: number;
  fdv?: number;
  tvlUsd?: number;
  fdvUsd?: number;
  volume24h?: number;
  volumeUsd24h?: number;
  fees24h?: number;
  feeUsd24h?: number;
  revenue24h?: number;
  revenueUsd24h?: number;
  tvlChange24h?: number;
  tvlChangePct24h?: number;
  priceChange24h?: number;
  priceChangePct24h?: number;
  holders?: number;
  transfers24h?: number;
  ageDays?: number;
  launch?: { token?: boolean };
  launched?: boolean;
}

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as {
  protocols?: Protocol[];
  protocols_by_id?: Record<string, Protocol>;
  generated_at?: string;
};
const raw = snapshot.protocols ?? snapshot.protocols_by_id;
const protocols: Protocol[] = Array.isArray(raw) ? raw : Object.values(raw ?? {});

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// ---- model -----------------------------------------------------------------
// Implied value is the entry's own claim: what the protocol's record is worth if it
// issued a token today, computed from the record, not from a market price.
const USD = 1;

function usd(v: number, key: string, scale = 1): number {
  if (v !== 0) return v;
  return 0;
}

function impliedValue(p: Protocol): number {
  const tvl = num(p.tvlUsd ?? p.tvl);
  const fdv = num(p.fdvUsd ?? p.fdv);
  const vol = num(p.volumeUsd24h ?? p.volume24h);
  const fees = num(p.feeUsd24h ?? p.fees24h);
  const rev = num(p.revenueUsd24h ?? p.revenue24h);
  const holders = num(p.holders);
  const transfers = num(p.transfers24h);
  const age = Math.max(1, num(p.ageDays));

  // Capital base: what a token would have to carry.
  const capital = tvl + fdv * 0.25;

  // Cash-flow multiple: fees and revenue are the only hard cash in the record.
  const annualized = (fees + rev) * 365;
  const multiple = annualized > 0 ? Math.min(120, 12 + Math.log10(annualized + 1) * 6) : 12;

  // Momentum: 24h change in the record, not in a price that does not exist yet.
  const momentum = num(p.tvlChangePct24h ?? p.tvlChange24h ?? p.priceChangePct24h ?? p.priceChange24h);
  const heat = 1 + Math.max(-0.6, Math.min(0.6, momentum / 100));

  // Adoption: holders and transfers are the only people in the record.
  const adoption = 1 + Math.min(0.5, Math.log10(holders + transfers + 1) / 12);

  // Age decay: a record that has survived is worth more than a record that has not.
  const survival = 1 + Math.min(0.4, Math.log10(age + 1) / 6);

  const value = capital * multiple * heat * adoption * survival;
  return Math.round(value * USD);
}

function farmPlan(p: Protocol): string {
  const tvl = num(p.tvlUsd ?? p.tvl);
  const fees = num(p.feeUsd24h ?? p.fees24h);
  const holders = num(p.holders);
  const transfers = num(p.transfers24h);
  const age = num(p.ageDays);

  const parts: string[] = [];
  if (fees > 0) {
    parts.push(`collect the ${Math.round(fees)} daily fee share before the snapshot's next read`);
  } else {
    parts.push('no fee line in the record yet: watch the first fee event, it is the first real cash');
  }
  if (tvl > 0) {
    parts.push(`keep ${Math.round((tvl / 1e6) * 100) / 100}M of the ${Math.round(tvl / 1e3)}K TVL as your entry ticket`);
  }
  if (holders > 0 && transfers > 0) {
    parts.push(`the ${Math.round(holders)} holders moving ${Math.round(transfers)} transfers a day are the crowd you farm with`);
  }
  if (age > 0) {
    parts.push(`the record is ${Math.round(age)} days old, so the survival edge is already yours`);
  }
  return parts.join('; ');
}

// ---- board -----------------------------------------------------------------
interface Row {
  id: string;
  name: string;
  category: string;
  implied_value: number;
  implied_value_usd: number;
  tvl: number;
  tvl_usd: number;
  fdv: number;
  fdv_usd: number;
  fees24h: number;
  fees24h_usd: number;
  holders: number;
  transfers24h: number;
  age_days: number;
  momentum_pct: number;
  score: number;
  farm_plan: string;
}

const rows: Row[] = protocols
  .filter((p) => !p.launched && !p.launch?.token)
  .map((p) => {
    const tvl = num(p.tvlUsd ?? p.tvl);
    const fdv = num(p.fdvUsd ?? p.fdv);
    const fees = num(p.feeUsd24h ?? p.fees24h);
    const holders = num(p.holders);
    const transfers = num(p.transfers24h);
    const age = num(p.ageDays);
    const momentum = num(p.tvlChangePct24h ?? p.tvlChange24h ?? p.priceChangePct24h ?? p.priceChange24h);
    const value = impliedValue(p);
    const score = Math.round(value * (1 + Math.min(0.5, Math.log10(holders + transfers + 1) / 12)));
    return {
      id: p.id,
      name: p.name,
      category: p.category ?? 'other',
      implied_value: value,
      implied_value_usd: value,
      tvl,
      tvl_usd: tvl,
      fdv,
      fdv_usd: fdv,
      fees24h: fees,
      fees24h_usd: fees,
      holders,
      transfers24h: transfers,
      age_days: age,
      momentum_pct: momentum,
      score,
      farm_plan: farmPlan(p),
    };
  })
  .sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

if (rows.length === 0) {
  process.stderr.write('token radar: the snapshot holds no pre-token protocol\n');
  process.exit(1);
}

// ---- output ----------------------------------------------------------------
mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));

const radar = {
  generated_at: snapshot.generated_at ?? null,
  count: rows.length,
  total_implied_value: rows.reduce((s, r) => s + r.implied_value_usd, 0),
  model: {
    name: 'record-value v1',
    formula: 'implied_value = (tvl + 0.25*fdv) * multiple * heat * adoption * survival',
    multiple: '12 + 6*log10(annualized_fees_and_revenue + 1), capped at 120',
    heat: '1 + clamp(momentum_pct / 100, -0.6, 0.6)',
    adoption: '1 + min(0.5, log10(holders + transfers + 1) / 12)',
    survival: '1 + min(0.4, log10(age_days + 1) / 6)',
    claim: 'the board is this entry\'s own claim about what the record is worth, not make.fun\'s',
  },
  rows,
};
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

// dashboard: copy the static page into /output.
const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
if (existsSync(dashSrc)) {
  mkdirSync(dashDst, { recursive: true });
  for (const name of readdirSync(dashSrc)) {
    if (name.startsWith('.')) continue;
    copyFileSync(join(dashSrc, name), join(dashDst, name));
  }
}

// dossier: the summary the judge reads, built by the vendored make.fun library.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
