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
//                           JSON bytes: the screenshots plus a text of the page's source

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes: number; screenshot_max?: number; screenshot_max_bytes?: number }

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function walk(dir: string, out: { path: string; bytes: number }[]): void {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push({ path: full, bytes: st.size });
  }
}

export function buildDossier(dir: string, caps: Caps): string {
  const files: { path: string; bytes: number }[] = [];
  walk(dir, files);
  const text = files
    .filter((f) => f.bytes <= caps.text_max_bytes)
    .map((f) => `--- ${f.path} (${f.bytes} bytes) ---\n${readText(f.path)}`)
    .join('\n');
  const dossier = {
    schema: 'makefun/dossier/v1',
    text,
    files: files.map((f) => ({ path: f.path, bytes: f.bytes })),
  };
  return JSON.stringify(dossier);
}
