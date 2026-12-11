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
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = '/output';

function readJson(name: string): unknown {
  const p = join(INPUT_DIR, name);
  return JSON.parse(readFileSync(p, 'utf8'));
}

function writeJson(name: string, value: unknown): void {
  writeFileSync(join(OUTPUT_DIR, name), JSON.stringify(value, null, 2) + '\n');
}

function copyTree(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const from = join(src, entry);
    if (statSync(from).isDirectory()) copyTree(from, join(dest, entry));
    else copyFileSync(from, join(dest, entry));
  }
}

const snapshot = readJson('snapshot.json') as {
  protocols?: Array<Record<string, unknown>>;
};

const scored = (snapshot.protocols ?? []).map((p) => scoreToken(p));
const board = renderBoard(scored);

mkdirSync(OUTPUT_DIR, { recursive: true });
writeJson('board.json', { ...board, sweepSteps: SWEEP_STEPS });
writeJson('dossier.json', { sweepSteps: SWEEP_STEPS, protocols: scored });
copyTree(join(HERE, 'dashboard'), join(OUTPUT_DIR, 'dashboard'));
copyTree(join(HERE, 'game'), join(OUTPUT_DIR, 'game'));
