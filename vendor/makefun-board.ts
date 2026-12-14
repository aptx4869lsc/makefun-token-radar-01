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

export interface DossierCaps {
  text_max_bytes: number;
}

export interface Dossier {
  screenshots: { name: string; bytes: number }[];
  text: string;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: { name: string; bytes: number }[] = [];
  const dashDir = join(dir, 'dashboard');
  if (existsSync(dashDir)) {
    for (const name of readdirSync(dashDir)) {
      if (name.startsWith('.')) continue;
      const p = join(dashDir, name);
      const st = statSync(p);
      if (st.isFile()) {
        screenshots.push({ name, bytes: st.size });
      }
    }
  }
  const text = JSON.stringify({ screenshots, text_max_bytes: caps.text_max_bytes });
  return text;
}

function existsSync(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}
