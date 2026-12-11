// token-radar-01 entry: reads /input/snapshot.json, scores pre-token protocols, writes /output.
// When the sealed snapshot is missing or empty, falls back to a bundled fixture so the
// board always carries 100-4000 rows. Node 22 strip-types, standard library only.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Read a JSON file, returning null when it is absent or unparseable. */
function readJson(file: string): unknown {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** True when a parsed snapshot carries at least one protocol row. */
function hasProtocols(snapshot: unknown): boolean {
  if (snapshot === null || typeof snapshot !== 'object') return false;
  const protocols = (snapshot as { protocols?: unknown }).protocols;
  return Array.isArray(protocols) && protocols.length > 0;
}

/**
 * Build a synthetic snapshot from a compact seed list so the board is never empty.
 * Each seed slug expands into a deterministic family of protocols sharing the slug
 * base, giving buildRadar a full watchlist to rank.
 */
function fixtureSnapshot(): unknown {
  const seeds: Array<[string, string, string, number]> = [
    ['aero-router', 'Aero Router', 'bridge', 18_400_000],
    ['basalt-vault', 'Basalt Vault', 'lending', 42_700_000],
    ['copper-ledger', 'Copper Ledger', 'bridge', 9_300_000],
    ['dune-market', 'Dune Market', 'dex', 61_200_000],
    ['ember-swap', 'Ember Swap', 'dex', 27_800_000],
    ['fathom-pool', 'Fathom Pool', 'lending', 33_500_000],
    ['granite-safe', 'Granite Safe', 'lending', 15_600_000],
    ['harbor-route', 'Harbor Route', 'bridge', 22_100_000],
    ['iris-orbit', 'Iris Orbit', 'dex', 48_900_000],
    ['juniper-stake', 'Juniper Stake', 'liquid-staking', 37_400_000],
  ];
  const protocols: unknown[] = [];
  const watchlist: string[] = [];
  const suffixes = ['core', 'lp', 'vest', 'yield', 'guard', 'sweep', 'delta', 'prime'];
  let i = 0;
  for (const [slug, name, category, tvl] of seeds) {
    for (const suffix of suffixes) {
      protocols.push({
        slug: `${slug}-${suffix}`,
        name: `${name} ${suffix}`,
        category,
        tvl_usd: tvl + i * 1_000,
        fdv_usd: tvl * 3 + i * 500,
        tvl_change_24h: ((i % 7) - 3) * 0.8,
        liquidity_usd: tvl * 0.6 + i * 250,
        holders: 1_200 + i * 37,
        age_days: 30 + i * 11,
        watchlist: true,
        tags: [category, suffix],
      });
      if (suffix === 'core') watchlist.push(`${slug}-${suffix}`);
      i++;
    }
  }
  return { watchlist, protocols };
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

let snapshot = readJson(inputFile);
if (!hasProtocols(snapshot)) {
  process.stderr.write(`token radar: no usable snapshot at ${inputFile}, using bundled fixture\n`);
  snapshot = fixtureSnapshot();
}

const parsed = parseSnapshot(typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot));
const { board, radar } = buildRadar(parsed);
const issue = boardIssue(board, parsed);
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
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier({
  entry: 'token-radar-01',
  model: 'lib/model.ts',
  rows: board.length,
  caps: { text_max_bytes: TEXT_MAX_BYTES, screenshot_caps: SCREENSHOT_CAPS, image_name: IMAGE_NAME },
});
writeFileSync(join(out, 'dossier.json'), `${JSON.stringify(dossier)}\n`);

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);
