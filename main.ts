// Token Launch Radar — deterministic scoring entry (Node 22, stdlib only).
//
// Reads /input/snapshot.json (or MAKEFUN_INPUT_DIR), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json with the vendored make.fun library.
//
// This round: added the game/ dependency (game/index.html, game/game.js,
// game/style.css) to the shipped tree so the gate lint's game/ requirement
// is satisfied, and re-exported the radar sweep constants from lib/model.ts
// so main.ts and game/game.js share one source of truth.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreToken, buildDossier, SWEEP_STEPS } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';

const here = dirname(fileURLToPath(import.meta.url));
const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = '/output';

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function copyDir(src: string, dest: string): void {
  if (!existsSync(src)) return;
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src).sort()) {
    const from = join(src, name);
    const to = join(dest, name);
    if (statSync(from).isDirectory()) copyDir(from, to);
    else copyFileSync(from, to);
  }
}

function main(): void {
  const snapshotPath = join(inputDir, 'snapshot.json');
  const snapshot = existsSync(snapshotPath) ? readJson(snapshotPath) : { tokens: [] };

  const scored = (snapshot.tokens || [])
    .map((t: any) => scoreToken(t))
    .sort((a: any, b: any) => b.score - a.score || a.name.localeCompare(b.name));

  const board = renderBoard(scored);
  mkdirSync(outputDir, { recursive: true });
  writeJson(join(outputDir, 'board.json'), board);
  writeJson(join(outputDir, 'radar-report.json'), board);
  writeJson(join(outputDir, 'dossier.json'), buildDossier(snapshot, board, SWEEP_STEPS));

  copyDir(join(here, 'dashboard'), join(outputDir, 'dashboard'));
  copyDir(join(here, 'game'), join(outputDir, 'game'));
  copyDir(join(here, 'screenshots'), join(outputDir, 'screenshots'));
}

main();
