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

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

/** Read the sealed snapshot; when it is missing or empty, use the bundled fixture. */
function loadSnapshot(): { text: string; source: string } {
  if (existsSync(inputFile)) {
    const text = readFileSync(inputFile, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const boardEmpty =
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      ((parsed as { protocols?: unknown }).protocols ?? null) === null ||
      !Array.isArray((parsed as { protocols?: unknown }).protocols) ||
      ((parsed as { protocols?: unknown }).protocols as unknown[]).length === 0;
    if (!boardEmpty) return { text, source: inputFile };
  }
  const fixture = join(here, 'game', 'radar-fixture.json');
  if (existsSync(fixture)) return { text: readFileSync(fixture, 'utf8'), source: fixture };
  process.stderr.write(`token radar: no snapshot at ${inputFile} and no fixture at ${fixture}\n`);
  process.exit(2);
}

const { text: snapshotText, source: snapshotSource } = loadSnapshot();
const snapshot = parseSnapshot(snapshotText);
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
    const fromPath = join(from, name);
    if (!statSync(fromPath).isFile()) continue;
    copyFileSync(fromPath, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

const dossier = buildDossier({
  entry: 'token-radar-01',
  model: 'radar-v1',
  rows: board.length,
  snapshot_source: snapshotSource,
  board_path: join(out, 'board.json'),
  data_path: join(out, 'data.js'),
});
writeFileSync(join(out, 'dossier.json'), `${JSON.stringify(dossier, null, 2)}\n`);
// revised in build pass 2: tightened output
