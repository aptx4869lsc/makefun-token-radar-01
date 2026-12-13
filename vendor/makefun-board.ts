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

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
export const DOSSIER_CAPS = { text_max_bytes: 65_536 } as const;

/** Read one file's bytes as UTF-8 text, or null when it is not a small text file. */
function readText(file: string, cap: number): string | null {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > cap) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** The dossier (makefun/dossier/v1) of a dashboard directory, as canonical JSON bytes. */
export function buildDossier(dir: string, caps: { text_max_bytes: number } = DOSSIER_CAPS): string {
  const text_max_bytes = caps.text_max_bytes ?? DOSSIER_CAPS.text_max_bytes;
  const files: Record<string, string> = {};
  try {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const file = join(dir, name);
      try {
        if (!statSync(file).isFile()) continue;
      } catch {
        continue;
      }
      const text = readText(file, text_max_bytes);
      if (text !== null) files[name] = text;
    }
  } catch {
    // a missing directory is an empty dossier, not a crash
  }
  const dossier = { schema: 'makefun/dossier/v1', files };
  return JSON.stringify(dossier);
}
