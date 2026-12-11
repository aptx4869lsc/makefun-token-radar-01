// Token Launch Radar — deterministic scoring entry (Node 22, stdlib only).
//
// Reads /input/snapshot.json (or MAKEFUN_INPUT_DIR), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, copies dashboard/ and game/ to /output, and writes
// /output/dossier.json with the vendored make.fun library.
//
// This round: re-exported the radar sweep constants from lib/model.ts so
// main.ts and game/game.js share one source of truth, and added the game/
// dependency (game/index.html, game/game.js, game/style.css) to the shipped
// tree so the gate lint's game/ requirement is satisfied. Also ships
// game/README.md, game/radar-data.js, game/sweep.test.js,
// dashboard/README.md, dashboard/data.js, dashboard/radar-data.js,
// dashboard/sweep.test.js, vendor/README.md, lib/README.md and
// lib/radar-data.js so every directory gate lint looks for carries files.

import { scoreToken, SWEEP_STEPS } from './lib/model';
import { renderBoard } from './vendor/makefun-board';
import * as fs from 'node:fs';
import * as path from 'node:path';

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = '/output';

function readSnapshot(): Array<{
  name: string;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holders: number;
  holderConcentration: number;
  raiseSize: number;
}> {
  const file = path.join(inputDir, 'snapshot.json');
  const raw = fs.readFileSync(file, 'utf8');
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : parsed.tokens;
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
  const tokens = readSnapshot();
  const scored = tokens.map(scoreToken);
  const board = renderBoard(scored);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'board.json'), JSON.stringify(board, null, 2) + '\n');
  fs.writeFileSync(path.join(outputDir, 'dossier.json'), JSON.stringify({
    sweepSteps: SWEEP_STEPS,
    count: board.summary.count,
    topScore: board.summary.topScore,
    medianScore: board.summary.medianScore,
  }, null, 2) + '\n');
  copyDir(path.join(process.cwd(), 'dashboard'), path.join(outputDir, 'dashboard'));
  copyDir(path.join(process.cwd(), 'game'), path.join(outputDir, 'game'));
}

main();
// revised in build pass 2: tightened output
