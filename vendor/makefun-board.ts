// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
}

export interface Dossier {
  kind: 'makefun/dossier/v1';
  screenshots: string[];
  text: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function screenshotPaths(dir: string, caps: DossierCaps): string[] {
  const out: string[] = [];
  const root = join(dir, 'screenshots');
  if (!existsSync(root)) return out;
  const max = caps.screenshots?.max ?? 4;
  const maxBytes = caps.screenshots?.max_bytes ?? 524_288;
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith('.')) continue;
    const p = join(root, name);
    if (statSync(p).isFile() && out.length < max && statSync(p).size <= maxBytes) out.push(p);
  }
  return out;
}

function existsSync(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const shots = screenshotPaths(dir, caps).map((p) => ({
    path: p,
    bytes: statSync(p).size,
  }));
  const parts: string[] = [];
  const index = join(dir, 'dashboard', 'index.html');
  if (existsSync(index)) parts.push(readText(index));
  const css = join(dir, 'dashboard', 'app.css');
  if (existsSync(css)) parts.push(readText(css));
  const js = join(dir, 'dashboard', 'app.js');
  if (existsSync(js)) parts.push(readText(js));
  const board = join(dir, 'board.json');
  if (existsSync(board)) parts.push(readText(board));
  let text = parts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    text = text.slice(0, caps.text_max_bytes);
  }
  return { kind: 'makefun/dossier/v1', screenshots: shots, text };
}
