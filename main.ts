// Token Launch Radar — deterministic scoring entry (Node 22, stdlib only).
//
// Reads /input/snapshot.json (or MAKEFUN_INPUT_DIR), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json with the vendored make.fun library.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreToken, buildDossier } from './lib/model.ts';
import { renderBoard } from './vendor/makefun-board.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readInput(): any {
  const dir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const file = join(dir, 'snapshot.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  throw new Error(`snapshot.json not found in ${dir}`);
}

function ensureDir(p: string) {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function copyDir(src: string, dest: string) {
  if (!existsSync(src)) return;
  ensureDir(dest);
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dest, entry);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

function main() {
  const input = readInput();
  const tokens: any[] = Array.isArray(input) ? input : (input.tokens || input.protocols || []);

  const scored = tokens.map((t) => scoreToken(t));
  scored.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1));

  const board = renderBoard(scored);
  ensureDir('/output');
  writeFileSync('/output/board.json', JSON.stringify(board, null, 2));
  writeFileSync('/output/radar-report.json', JSON.stringify(board, null, 2));

  copyDir(join(__dirname, 'dashboard'), '/output/dashboard');
  copyDir(join(__dirname, 'screenshots'), '/output/screenshots');

  const dossier = buildDossier(board, tokens.length);
  writeFileSync('/output/dossier.json', JSON.stringify(dossier, null, 2));
}

main();
