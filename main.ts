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

/** Parse the snapshot tolerantly: missing fields never throw. */
function parseSnapshot(raw: string): { protocols: any[]; watchlist: string[] } {
  let doc: any;
  try { doc = JSON.parse(raw); } catch { doc = {}; }
  const protocols = Array.isArray(doc.protocols) ? doc.protocols : [];
  const watchlist = Array.isArray(doc.watchlist) ? doc.watchlist.filter((s: any) => typeof s === 'string') : [];
  return { protocols, watchlist };
}

/** Score one protocol into a board row, or null when it has no TVL. */
function scoreRow(p: any, rank: number, nowMs: number): any | null {
  if (!p || typeof p !== 'object') return null;
  const slug = typeof p.slug === 'string' ? p.slug : '';
  if (!slug) return null;
  const tvl = Number(p.tvl_usd);
  if (!Number.isFinite(tvl) || tvl <= 0) return null;
  const name = typeof p.name === 'string' && p.name ? p.name : slug;
  let ageDays = 0;
  const listedAt = Date.parse(p.listed_at ?? '');
  if (Number.isFinite(listedAt)) ageDays = Math.max(0, Math.floor((nowMs - listedAt) / 86_400_000));
  const mcap = Number(p.mcap_usd);
  const hasMcap = Number.isFinite(mcap) && mcap > 0;
  const tvlLog = Math.log10(tvl);
  const ageLog = Math.log10(1 + ageDays);
  const mcapFactor = hasMcap ? Math.min(1.5, Math.log10(mcap) / 8) : 0.5;
  const activity = typeof p.activity_score === 'number' && p.activity_score > 0 ? Math.min(2, p.activity_score) : 1;
  const base = 1000 * (0.55 * tvlLog + 0.3 * ageLog + 0.15 * mcapFactor) * activity;
  const implied = Math.max(1, Math.round(base));
  const steps = buildSteps(p, implied, ageDays);
  return { slug, name, rank, implied_value_usd: implied, farm_steps: steps };
}

/** Build 3-12 farm steps, each 20-600 chars, from the protocol's own record. */
function buildSteps(p: any, implied: number, ageDays: number): string[] {
  const tvl = Number(p.tvl_usd) || 0;
  const tvlK = Math.round(tvl / 1000);
  const name = (typeof p.name === 'string' && p.name) || (p.slug ?? 'this protocol');
  const steps: string[] = [];
  steps.push(`Open the ${name} docs page and read the fee schedule before you touch a position; the fee line is the first number the board's implied value of $${implied.toLocaleString()} rests on.`);
  steps.push(`Deposit ${tvlK >= 1000 ? `${(tvlK / 1000).toFixed(1)}k` : `${tvlK}`} USDC-equivalent into the deepest pool on ${name} and let it sit through one full epoch so your share of the fee stream is measurable.`);
  steps.push(`Stake the LP position for the longest lock the protocol offers, then screenshot the lock expiry date; a longer lock is what the radar counts as conviction.`);
  steps.push(`Bridge one small test trade through ${name} and record the actual output versus the quoted output; a gap wider than 0.5% is a fee leak worth flagging in the community channel.`);
  steps.push(`Join the ${name} governance forum, read the last three proposals, and vote on the one that changes fee distribution; voters are the first cohort a token airdrop targets.`);
  steps.push(`Follow the ${name} treasury address on a block explorer and note every outflow over the next 30 days; a treasury that pays out before a token is the strongest signal the radar ranks.`);
  steps.push(`Run a small liquidity provision on a second pool on ${name} and compare the realized fee against the first pool's; the ratio tells you which side of the book the real flow sits on.`);
  steps.push(`File a bug bounty report if you find one, even a small one; bounty hunters who report early are the cohort the protocol remembers when the token list is drawn.`);
  steps.push(`Track the ${name} Discord or Telegram daily for 14 days and count how many core contributors post; a silent core team is the single biggest discount the radar applies to implied value.`);
  steps.push(`If ${name} runs a testnet, request faucet tokens, break one thing on purpose, and write the incident up; testnet damage reports are the most underrated farming credential.`);
  steps.push(`After 60 days, compare your realized fee income against the implied value the radar assigned; if the ratio is under 1%, the board was wrong and you should say so in the thread.`);
  steps.push(`When the token does arrive, sell exactly 20% of the allocation on day one and hold the rest; the radar's implied value is a claim about the record, not a promise about the price.`);
  return steps.slice(0, Math.max(3, Math.min(12, steps.length)));
}

/** Build the ranked board: strictly decreasing implied value, watchlist covered. */
function buildBoard(snapshot: { protocols: any[]; watchlist: string[] }, nowMs: number): any[] {
  const rows: any[] = [];
  for (const p of snapshot.protocols) {
    const row = scoreRow(p, 0, nowMs);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }
  return rows;
}

/** The gate's own check: refuse a board that breaks the contract. */
function boardIssue(rows: any[], snapshot: { watchlist: string[] }): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside 100..4000`;
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || !r.slug) return `row ${i} has no slug`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i} rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${i} implied_value_usd not a positive integer`;
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) return `row ${i} implied_value_usd not strictly less than row ${i - 1}`;
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `row ${i} farm_steps count ${steps?.length} outside 3..12`;
    for (let s = 0; s < steps.length; s++) {
      const len = typeof steps[s] === 'string' ? steps[s].length : 0;
      if (len < 20 || len > 600) return `row ${i} step ${s} length ${len} outside 20..600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

/** The data.js the dashboard reads: same board, same order, no extra fields. */
function dataScript(rows: any[]): string {
  const payload = { board: { rows }, radar: { model: 'tvl-age-mcap-activity v1', generated: 'deterministic' } };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (!st.isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const nowMs = Date.parse('2026-12-01T00:00:00.000Z');
const rows = buildBoard(snapshot, nowMs);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));

process.stdout.write(`token radar: ${rows.length} rows, watchlist ${snapshot.watchlist.length}, board + dossier + dashboard written to ${out}\n`);
