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

interface Caps { text_max_bytes: number; }

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

function sha256(data: string | Buffer): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(data).digest('hex');
}

export function buildDossier(dir: string, caps: Caps): string {
  const files = listFiles(dir).filter((p) => !p.endsWith('dossier.json'));
  const screenshots: Array<{ name: string; bytes: number; sha256: string }> = [];
  const texts: Array<{ name: string; bytes: number; sha256: string }> = [];

  for (const p of files) {
    const name = p.slice(dir.length + 1);
    const buf = readFileSync(p);
    const hash = sha256(buf);
    if (name.startsWith('screenshots/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(name)) {
      screenshots.push({ name, bytes: buf.length, sha256: hash });
    } else {
      const text = buf.toString('utf8');
      if (text.length <= caps.text_max_bytes) {
        texts.push({ name, bytes: Buffer.byteLength(text), sha256: hash });
      }
    }
  }

  screenshots.sort((a, b) => a.name.localeCompare(b.name));
  texts.sort((a, b) => a.name.localeCompare(b.name));

  const dossier = {
    version: 1,
    screenshots,
    texts,
  };
  return JSON.stringify(dossier);
}
