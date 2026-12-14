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

export interface DossierCaps { text_max_bytes: number }

export interface Dossier {
  schema: 'makefun/dossier/v1';
  dashboard: { files: Array<{ name: string; bytes: number }> };
  screenshots: Array<{ name: string; bytes: number }>;
  text: string;
}

/** Read one regular file's bytes as UTF-8 text, or '' when it is not there. */
function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** List a directory's regular files, skipping names that start with a dot. */
function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((n) => !n.startsWith('.'))
      .filter((n) => statSync(join(dir, n)).isFile())
      .sort();
  } catch {
    return [];
  }
}

/** The dossier the scorer reads: the dashboard files, the screenshots, and a text of the page. */
export function buildDossier(dir: string, caps: DossierCaps): string {
  const dash = listFiles(join(dir, 'dashboard'));
  const shots = listFiles(join(dir, 'screenshots'));
  const text = dash
    .map((n) => readText(join(dir, 'dashboard', n)))
    .join('\n')
    .slice(0, caps.text_max_bytes);
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: dash.map((n) => ({ name: n, bytes: statSync(join(dir, 'dashboard', n)).size })),
    screenshots: shots.map((n) => ({ name: n, bytes: statSync(join(dir, 'screenshots', n)).size })),
    text,
  };
  return JSON.stringify(dossier);
}
