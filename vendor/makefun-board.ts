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

export interface DossierCaps { text_max_bytes: number }

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: { name: string; bytes: number }[];
  text: string;
}

/** Read one regular file's bytes, or null when it is absent. */
function readBytes(path: string): Buffer | null {
  try {
    if (!statSync(path).isFile()) return null;
    return readFileSync(path);
  } catch {
    return null;
  }
}

/** The dashboard's text: index.html plus app.css plus app.js, in that order, capped at text_max_bytes. */
function pageText(dir: string, caps: DossierCaps): string {
  const parts: string[] = [];
  let bytes = 0;
  for (const name of ['index.html', 'app.css', 'app.js']) {
    const buf = readBytes(join(dir, name));
    if (buf === null) continue;
    parts.push(buf.toString('utf8'));
    bytes += buf.length;
    if (bytes >= caps.text_max_bytes) break;
  }
  return parts.join('\n');
}

/** Build the dossier of a dashboard directory. */
export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: { name: string; bytes: number }[] = [];
  try {
    for (const name of readdirSync(join(dir, 'screenshots')).sort()) {
      const buf = readBytes(join(dir, 'screenshots', name));
      if (buf !== null) screenshots.push({ name, bytes: buf.length });
    }
  } catch {
    screenshots;
  }
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: pageText(dir, caps),
  };
  return JSON.stringify(dossier);
}
