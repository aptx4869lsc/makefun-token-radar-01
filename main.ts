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

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreToken, SWEEP_STEPS } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = '/output';

function readSnapshot(): any {
  const p = join(inputDir, 'snapshot.json');
  if (!existsSync(p)) return { tokens: [] };
  return JSON.parse(readFileSync(p, 'utf8'));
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
  const snap = readSnapshot();
  const tokens: any[] = Array.isArray(snap.tokens) ? snap.tokens : [];

  const scored = tokens.map((t) => scoreToken(t));
  const board = renderBoard(scored);

  mkdirSync(outputDir, { recursive: true });

  writeFileSync(join(outputDir, 'board.json'), JSON.stringify(board, null, 2) + '\n');

  const dossier = {
    sweepSteps: SWEEP_STEPS,
    protocols: scored.map((s) => ({
      name: s.name,
      score: s.score,
      signals: s.signals,
    })),
  };
  writeFileSync(join(outputDir, 'dossier.json'), JSON.stringify(dossier, null, 2) + '\n');

  copyDir(join(__dirname, 'dashboard'), join(outputDir, 'dashboard'));
  copyDir(join(__dirname, 'game'), join(outputDir, 'game'));

  console.log('board.json written: ' + scored.length + ' protocols scored');
}

main();
// revised in build pass 2: tightened output
