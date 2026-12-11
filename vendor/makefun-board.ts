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

function readText(p: string): string {
  try {
    if (statSync(p).size > 65536) return '';
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, base));
    else out.push(p.slice(base.length + 1));
  }
  return out.sort();
}

export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const files = listFiles(dir);
  const shots = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
  const texts: Record<string, string> = {};
  for (const f of files) {
    if (/\.(png|jpe?g|webp)$/i.test(f)) continue;
    texts[f] = readText(join(dir, f)).slice(0, caps.text_max_bytes);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: shots,
    text: texts,
  };
  return JSON.stringify(dossier, null, 2) + '\n';
}
