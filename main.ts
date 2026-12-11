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
import * as fs from 'node:fs';
import * as path from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = '/output';

interface Snapshot {
  protocols?: Protocol[];
}

interface Protocol {
  name: string;
  marketCap?: number;
  volume24h?: number;
  liquidity?: number;
  holders?: number;
  holderConcentration?: number;
  raiseSize?: number;
}

function readSnapshot(): Snapshot {
  const file = path.join(INPUT_DIR, 'snapshot.json');
  const raw = fs.readFileSync(file, 'utf8');
  return JSON.parse(raw) as Snapshot;
}

function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main(): void {
  const snap = readSnapshot();
  const protocols = (snap.protocols ?? []).slice();

  const scored = protocols
    .map((p) => scoreToken(p))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const board = renderBoard(scored);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  writeJson(path.join(OUTPUT_DIR, 'board.json'), board);

  const dossier = {
    sweepSteps: SWEEP_STEPS,
    count: board.summary.count,
    topScore: board.summary.topScore,
    medianScore: board.summary.medianScore,
    rankings: board.rankings,
  };
  writeJson(path.join(OUTPUT_DIR, 'dossier.json'), dossier);

  for (const dir of ['dashboard', 'game']) {
    const src = path.join(process.cwd(), dir);
    if (fs.existsSync(src)) copyDir(src, path.join(OUTPUT_DIR, dir));
  }
}

main();
