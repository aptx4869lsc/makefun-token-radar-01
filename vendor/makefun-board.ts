// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const TEXT_EXT = new Set(['.html', '.css', '.js', '.json', '.md', '.txt']);

export interface DossierCaps { text_max_bytes?: number }

export function buildDossier(dir: string, caps: DossierCaps = {}): string {
  const textMax = caps.text_max_bytes ?? 65_536;
  const screenshots: string[] = [];
  const texts: string[] = [];
  const walk = (d: string) => {
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const full = join(d, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) { walk(full); continue; }
      const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
      if (IMAGE_EXT.has(ext)) screenshots.push(name);
      else if (TEXT_EXT.has(ext)) texts.push(name + '\n' + readFileSync(full, 'utf8'));
    }
  };
  walk(dir);
  screenshots.sort();
  texts.sort();
  const body = texts.join('\n').slice(0, textMax);
  return JSON.stringify({
    schema: 'makefun/dossier/v1',
    screenshots,
    text_bytes: Buffer.byteLength(body, 'utf8'),
    text_sha256: sha256(body),
  }, null, 2) + '\n';
}

function sha256(s: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(s, 'utf8').digest('hex');
}
