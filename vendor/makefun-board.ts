// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install. Copy it to
// vendor/makefun-board.ts in your repository (a copy anywhere else counts as lines you wrote) and import it:
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps { text_max_bytes: number; }

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: { name: string; bytes: number }[];
  text: string;
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: { name: string; bytes: number }[] = [];
  const dashDir = join(dir, 'dashboard');
  if (isFile(dashDir)) {
    screenshots.push({ name: 'dashboard', bytes: statSync(dashDir).size });
  }
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (isFile(p)) screenshots.push({ name, bytes: statSync(p).size });
  }
  const text = readFileSync(join(dir, 'dashboard', 'index.html'), 'utf8');
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: text.slice(0, caps.text_max_bytes),
  };
  return JSON.stringify(dossier);
}
