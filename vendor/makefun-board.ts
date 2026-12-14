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

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps { text_max_bytes: number }

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: { name: string; bytes: number }[];
  text: string;
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const files = walk(dir, []).sort();
  const screenshots = files
    .filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f))
    .map((f) => ({ name: f, bytes: statSync(f).size }));
  const parts: string[] = [];
  for (const f of files) {
    if (/\.(png|jpe?g|webp|gif)$/i.test(f)) continue;
    parts.push(`--- ${f} ---\n${readFileSync(f, 'utf8')}`);
  }
  let text = parts.join('\n\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    text = text.slice(0, caps.text_max_bytes);
  }
  const dossier: Dossier = { schema: 'makefun/dossier/v1', screenshots, text };
  return JSON.stringify(dossier);
}
