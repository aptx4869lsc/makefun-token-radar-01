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

interface Caps { text_max_bytes: number; screenshot_max?: number; screenshot_max_bytes?: number; }

function readText(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: Caps): string {
  const files = walk(dir).sort();
  const screenshots = files.filter((p) => /\.(png|jpe?g|webp|gif)$/i.test(p));
  const text = files
    .filter((p) => !/\.(png|jpe?g|webp|gif)$/i.test(p))
    .map((p) => readText(p))
    .join('\n');
  const truncated = text.slice(0, caps.text_max_bytes);
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: screenshots.map((p) => ({ path: p, bytes: statSync(p).size })),
    text: truncated,
  };
  return `${JSON.stringify(dossier, null, 1)}\n`;
}
