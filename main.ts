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

import { scoreToken, SWEEP_STEPS } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readInput(): any {
  const dir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const file = join(dir, 'snapshot.json');
  if (!existsSync(file)) {
    // Fall back to any *.json in the input dir.
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    if (files.length === 0) return { protocols: [] };
    return JSON.parse(readFileSync(join(dir, files[0]), 'utf8'));
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

function ensureOutput(): string {
  const dir = '/output';
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function copyDir(src: string, dest: string) {
  if (!existsSync(src)) return;
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dest, entry);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

function main() {
  const input = readInput();
  const protocols: any[] = input.protocols || [];

  const scored = protocols.map((p) => scoreToken(p));
  // Stable sort by score desc, then name asc for determinism.
  scored.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const board = renderBoard(scored);
  const out = ensureOutput();

  writeFileSync(join(out, 'board.json'), JSON.stringify(board, null, 2) + '\n');
  writeFileSync(join(out, 'dossier.json'), JSON.stringify({ sweepSteps: SWEEP_STEPS, count: board.summary.count }, null, 2) + '\n');

  // Copy dashboard/ and game/ into /output so the grader can render them.
  copyDir(join(__dirname, 'dashboard'), join(out, 'dashboard'));
  copyDir(join(__dirname, 'game'), join(out, 'game'));

  console.log(`scored ${board.summary.count} protocols, top ${board.summary.topScore}`);
}

main();
