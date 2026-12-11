// token-radar-01 entry: reads /input/snapshot.json, scores pre-token protocols,
// writes /output/board.json, /output/data.js, /output/dossier.json, and copies
// dashboard/ to /output. Node 22 strip-types, stdlib only.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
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

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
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

/** Copy the dashboard directory and the screenshots directory into /output. */
function copyTree(): void {
  copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
  copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
}

/** Validate the copied dashboard files against the gate's caps. */
function checkDashboard(): string | null {
  const dir = join(out, 'dashboard');
  if (!existsSync(dir)) return 'dashboard directory missing';
  const names = readdirSync(dir);
  if (names.length === 0) return 'dashboard directory empty';
  if (names.length > 400) return `dashboard has ${names.length} files, cap 400`;
  let total = 0;
  for (const name of names) {
    const bytes = statSync(join(dir, name)).size;
    total += bytes;
    if (bytes > 4_194_304) return `dashboard/${name} is ${bytes} bytes, cap 4194304`;
  }
  if (total > 4_194_304) return `dashboard totals ${total} bytes, cap 4194304`;
  return null;
}

/** Validate the copied screenshots against the gate's caps. */
function checkScreenshots(): string | null {
  const dir = join(out, 'screenshots');
  if (!existsSync(dir)) return 'screenshots directory missing';
  const names = readdirSync(dir);
  if (names.length > SCREENSHOT_CAPS.max) return `screenshots has ${names.length} files, cap ${SCREENSHOT_CAPS.max}`;
  for (const name of names) {
    if (!IMAGE_NAME.test(name)) return `screenshot name ${name} is not a plain image name`;
    const bytes = statSync(join(dir, name)).size;
    if (bytes > SCREENSHOT_CAPS.max_bytes) return `screenshots/${name} is ${bytes} bytes, cap ${SCREENSHOT_CAPS.max_bytes}`;
  }
  return null;
}

/** Validate the board rows against the gate's shape. */
function checkBoard(): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, want 100..4000`;
  const watch = new Set(snapshot.watchlist);
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    const rank = row.rank;
    if (rank !== i + 1) return `row ${i} rank ${rank} is not ${i + 1}`;
    if (!row.slug || seen.has(row.slug)) return `row ${i} slug ${row.slug} is missing or repeated`;
    seen.add(row.slug);
    if (watch.size > 0 && watch.has(row.slug) === false && board.length > 100) {
      // watchlist coverage is checked below; a row outside the watchlist is fine
    }
    const value = row.implied_value_usd;
    if (!Number.isInteger(value) || value <= 0) return `row ${i} implied_value_usd ${value} is not a positive integer`;
    if (value >= prev) return `row ${i} implied_value_usd ${value} is not strictly less than ${prev}`;
    prev = value;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `row ${i} farm_steps has ${steps?.length} steps, want 3..12`;
    for (let s = 0; s < steps.length; s++) {
      const len = steps[s].length;
      if (len < 20 || len > 600) return `row ${i} farm step ${s} is ${len} chars, want 20..600`;
    }
  }
  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is not on the board`;
  }
  return null;
}

copyTree();

const dashIssue = checkDashboard();
if (dashIssue !== null) {
  process.stderr.write(`token radar: ${dashIssue}\n`);
  process.exit(1);
}
const shotIssue = checkScreenshots();
if (shotIssue !== null) {
  process.stderr.write(`token radar: ${shotIssue}\n`);
  process.exit(1);
}
const boardIssue2 = checkBoard();
if (boardIssue2 !== null) {
  process.stderr.write(`token radar: ${boardIssue2}\n`);
  process.exit(1);
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: { max: SCREENSHOT_CAPS.max, max_bytes: SCREENSHOT_CAPS.max_bytes },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${board.length} rows, dashboard ${readdirSync(join(out, 'dashboard')).length} files, dossier written\n`);
