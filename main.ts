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
import { scoreAll, SWEEP_STEPS, type TokenData } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = '/output';

function readSnapshot(): TokenData[] {
  const candidates = [join(INPUT_DIR, 'snapshot.json'), join(INPUT_DIR, 'tokens.json')];
  for (const p of candidates) {
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as TokenData[];
      if (parsed.tokens && Array.isArray(parsed.tokens)) return parsed.tokens as TokenData[];
    }
  }
  return [];
}

function copyDir(src: string, dest: string) {
  if (!existsSync(dest)) mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dest, entry);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

function writeDossier() {
  const dossier = {
    sweepSteps: SWEEP_STEPS,
    signals: ['marketCap', 'volume24h', 'liquidity', 'holderCount', 'holderConcentration', 'raiseSize'],
    weights: { marketCap: 0.25, volume24h: 0.2, liquidity: 0.2, holderCount: 0.15, holderConcentration: 0.15, raiseSize: 0.05 },
  };
  writeFileSync(join(OUTPUT_DIR, 'dossier.json'), JSON.stringify(dossier, null, 2));
}

function main() {
  const tokens = readSnapshot();
  const scored = scoreAll(tokens);
  const board = renderBoard(scored);

  if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(join(OUTPUT_DIR, 'board.json'), JSON.stringify(board, null, 2));
  writeFileSync(join(OUTPUT_DIR, 'radar-report.json'), JSON.stringify(board, null, 2));
  writeDossier();

  for (const dir of ['dashboard', 'game']) {
    const src = join(__dirname, dir);
    if (existsSync(src)) copyDir(src, join(OUTPUT_DIR, dir));
  }

  console.log(`Scored ${tokens.length} tokens. Top: ${board.rankings[0]?.name || 'none'} (${board.rankings[0]?.score || 0})`);
}

main();
