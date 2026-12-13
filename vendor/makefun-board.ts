// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The scorer runs this same file, byte for byte, on what you hand in, and requires the dossier.json
// your program writes to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type DossierCaps = {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
  image_name: RegExp;
};

export function buildDossier(dir: string, caps: DossierCaps): unknown {
  const files: Record<string, unknown> = {};
  const walk = (rel: string): void => {
    const abs = join(dir, rel);
    if (!statSync(abs).isDirectory()) return;
    for (const name of readdirSync(abs)) {
      if (name.startsWith('.')) continue;
      const next = rel === '' ? name : `${rel}/${name}`;
      walk(next);
    }
  };
  walk('');
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const abs = join(dir, name);
    if (statSync(abs).isFile()) files[name] = { bytes: statSync(abs).size };
  }
  const text = readFileSync(join(dir, 'index.html'), 'utf8').slice(0, caps.text_max_bytes);
  return { version: 1, files, text_bytes: Buffer.byteLength(text), text };
}
