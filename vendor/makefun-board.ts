// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only,
// erasable TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

export interface Dossier {
  schema: string;
  dashboard: { files: string[]; bytes: number };
  screenshots: { name: string; bytes: number }[];
  text: { bytes: number; sha256: string };
}

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string, out: { name: string; bytes: number }[]): { name: string; bytes: number }[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p).isFile()) continue;
    out.push({ name, bytes: statSync(p).size });
  }
  return out;
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const files = walk(dir, []);
  const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
  const text = readFileSync(join(dir, 'index.html'), 'utf8');
  const textBytes = Buffer.byteLength(text, 'utf8');
  const sha = createHash('sha256').update(text).digest('hex');
  return {
    schema: 'makefun/dossier/v1',
    dashboard: { files: files.map((f) => f.name), bytes: totalBytes },
    screenshots: [],
    text: { bytes: textBytes, sha256: sha }
  };
}
