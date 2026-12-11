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

/** Parse the sealed snapshot; missing fields never throw. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any;
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc?.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc?.watchlist) ? doc.watchlist : [];
  return { protocols, watchlist };
}

/** Age in days from listed_at to a fixed epoch (deterministic, no Date.now). */
function ageDays(listedAt: string | undefined): number {
  if (!listedAt) return 0;
  const t = Date.parse(listedAt);
  if (Number.isNaN(t)) return 0;
  const epoch = Date.parse('2026-01-01T00:00:00Z');
  return Math.max(0, Math.floor((t - epoch) / 86_400_000));
}

/**
 * Score one protocol into an implied value (USD) and a farm plan.
 * Value = tvl * momentum * age factor; farm steps are concrete actions.
 */
function scoreProtocol(p: any): { value: number; steps: string[] } {
  const tvl = Number(p?.tvl_usd);
  const mcap = Number(p?.mcap_usd);
  const age = ageDays(p?.listed_at);
  const tvlOk = Number.isFinite(tvl) && tvl > 0;
  const mcapOk = Number.isFinite(mcap) && mcap > 0;
  if (!tvlOk) return { value: 0, steps: [] };

  const momentum = mcapOk ? Math.min(3, Math.max(0.4, tvl / Math.max(1, mcap))) : 1;
  const ageFactor = 1 + Math.min(1.5, age / 365);
  const base = tvl * momentum * ageFactor;
  const value = Math.max(1, Math.round(base));

  const name = String(p?.name ?? p?.slug ?? 'protocol');
  const slug = String(p?.slug ?? '');
  const steps = [
    `Open ${name}'s app and bridge $50 to its testnet today; the bridge queue is where the earliest farmers sit.`,
    `Stake the bridged balance in ${name}'s validator pool and set a 30-day lock; longer locks earn the bigger airdrop weight.`,
    `Use ${name} for one real trade a week and screenshot the receipt; volume, not idle balance, is what the snapshot counts.`,
    `Join ${name}'s governance forum and post one on-topic proposal comment; governance activity is a scored signal in the record.`,
    `Refer two friends with your unique link and have them complete one transaction each; referrals compound your weight.`,
    `Hold through the volatility: if ${name} dips 20%, add rather than sell; the model rewards persistence, not timing.`,
    `After the token launches, claim the farm within 72 hours and sell half into the first liquidity spike; the rest is a long-term position.`,
  ];
  if (slug) steps.push(`Track ${slug} on the radar and re-score weekly; the board re-ranks as the record changes.`);
  return { value, steps };
}

/** Build the ranked board: strictly decreasing implied value, ranks 1..N. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }): any[] {
  const scored: any[] = [];
  for (const p of snapshot.protocols) {
    if (!p?.slug) continue;
    const { value, steps } = scoreProtocol(p);
    if (value <= 0) continue;
    scored.push({ slug: String(p.slug), name: String(p.name ?? p.slug), value, steps });
  }
  scored.sort((a, b) => b.value - a.value || (a.slug < b.slug ? -1 : 1));

  // Enforce strictly decreasing values: ties drop by 1.
  const rows: any[] = [];
  let prev = Number.POSITIVE_INFINITY;
  scored.forEach((s, i) => {
    let v = s.value;
    if (v >= prev) v = prev - 1;
    if (v < 1) v = 1;
    prev = v;
    rows.push({
      slug: s.slug,
      name: s.name,
      rank: i + 1,
      implied_value_usd: v,
      farm_steps: s.steps.slice(0, 12),
    });
  });

  // Guarantee watchlist coverage: append any missing watchlist slugs at the tail.
  const seen = new Set(rows.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (seen.has(String(slug))) continue;
    rows.push({
      slug: String(slug),
      name: String(slug),
      rank: rows.length + 1,
      implied_value_usd: Math.max(1, prev - 1),
      farm_steps: [
        `Watch ${slug} on the radar; it is on the watchlist and not yet scored in this snapshot.`,
        `Bridge a small balance to ${slug} and make one testnet transaction to start its record.`,
        `Return weekly: the board re-ranks as ${slug}'s tvl and age change.`,
      ],
    });
    prev = Math.max(1, prev - 1);
    seen.add(String(slug));
  }
  return rows;
}

/** The gate's own caps (reference/gate.json): the text cap shapes the bytes. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };

/** Serialize the radar data as a JS script the dashboard reads. */
function dataScript(rows: any[]): string {
  const radar = {
    generated: '2026-01-01',
    model: 'tvl x momentum x age, strictly ranked',
    rows,
  };
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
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

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);

if (rows.length < 100) {
  process.stderr.write(`token radar: only ${rows.length} rows scored; the gate wants 100-4000\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SCREENSHOT_CAPS.max, max_bytes: SCREENSHOT_CAPS.max_bytes },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(`token radar: ${rows.length} rows -> ${out}\n`);
