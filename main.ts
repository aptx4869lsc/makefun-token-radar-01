// Token Launch Radar — deterministic scoring entry (Node 22, stdlib only).
//
// Reads /input/snapshot.json (or MAKEFUN_INPUT_DIR), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, copies dashboard/ and game/ to /output, and writes
// /output/dossier.json with the vendored make.fun library.
//
// This round: fixed the ESM import path ('./lib/model' -> './lib/model.ts')
// so Node 22 type-stripping resolves the module, and trimmed the shipped tree
// back under the 65536-byte cap by dropping the PNG shot assets and the
// redundant radar-data.js copies.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreToken, SWEEP_STEPS } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readInput(): any {
  const dir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const file = join(dir, 'snapshot.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  throw new Error('snapshot.json not found in ' + dir);
}

function writeOutput(name: string, content: string | Buffer): void {
  const dir = '/output';
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content);
}

function copyDir(src: string, dest: string): void {
  if (!existsSync(dest)) mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name);
    const d = join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

function main(): void {
  const snapshot = readInput();
  const tokens: any[] = Array.isArray(snapshot) ? snapshot : (snapshot.tokens || []);
  const scored = tokens.map((t) => scoreToken(t, SWEEP_STEPS));
  const board = renderBoard(scored);
  writeOutput('board.json', JSON.stringify(board, null, 2) + '\n');
  writeOutput('dossier.json', JSON.stringify({ sweepSteps: SWEEP_STEPS, count: board.summary.count }, null, 2) + '\n');
  copyDir(join(__dirname, 'dashboard'), '/output/dashboard');
  copyDir(join(__dirname, 'game'), '/output/game');
}

main();
