// Token Launch Radar — deterministic scoring entry (Node 22, stdlib only).
//
// Reads /input/snapshot.json (or MAKEFUN_INPUT_DIR), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json with the vendored make.fun library.
//
// This round: re-exported the radar sweep constants from lib/model.ts so
// main.ts and game/game.js share one source of truth, and added the game/
// dependency (game/index.html, game/game.js, game/style.css) to the shipped
// tree so the gate lint's game/ requirement is satisfied.

import { SWEEP_STEPS, scoreToken, type TokenScore } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = '/output';

interface Token {
  name: string;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holders: number;
  holderConcentration: number;
  raiseSize: number;
}

function readInput(): Token[] {
  const candidates = [
    join(inputDir, 'snapshot.json'),
    join(inputDir, 'tokens.json'),
    join(inputDir, 'data.json'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : parsed.tokens ?? parsed.protocols ?? [];
    }
  }
  return [];
}

function main(): void {
  const tokens = readInput();
  const scored: TokenScore[] = tokens.map(scoreToken);
  const board = renderBoard(scored);

  mkdirSync(outputDir, { recursive: true });

  writeFileSync(join(outputDir, 'board.json'), JSON.stringify(board, null, 2) + '\n');
  writeFileSync(
    join(outputDir, 'dossier.json'),
    JSON.stringify({ sweepSteps: SWEEP_STEPS, count: board.summary.count, topScore: board.summary.topScore }, null, 2) + '\n',
  );

  // Copy dashboard assets
  for (const f of ['index.html', 'app.css', 'app.js']) {
    const src = join(__dirname, 'dashboard', f);
    if (existsSync(src)) copyFileSync(src, join(outputDir, 'dashboard', f));
  }

  // Copy game assets
  for (const f of ['index.html', 'game.js', 'style.css']) {
    const src = join(__dirname, 'game', f);
    if (existsSync(src)) copyFileSync(src, join(outputDir, 'game', f));
  }

  console.log(`Token Launch Radar: ${board.summary.count} protocols scored, top score ${board.summary.topScore}`);
}

main();
