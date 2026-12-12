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
  screenshots?: { max: number; max_bytes: number };
  dashboard?: { max_files: number; max_bytes: number };
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  dashboard: { files: string[]; bytes: number };
  screenshots: { files: string[]; bytes: number };
  text: { bytes: number; sha256: string };
}

function walk(dir: string, out: string[]): string[] {
  if (!statSync(dir).isDirectory()) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function sha256Of(path: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function bytesOf(path: string): number {
  return statSync(path).size;
}

function textOf(dir: string, caps: DossierCaps): { bytes: number; sha256: string } {
  const files = walk(dir, []).filter((f) => f.endsWith('.html') || f.endsWith('.css') || f.endsWith('.js'));
  let raw = '';
  for (const f of files) raw += readFileSync(f, 'utf8');
  const bytes = Buffer.byteLength(raw, 'utf8');
  const capped = bytes > caps.text_max_bytes ? raw.slice(0, caps.text_max_bytes) : raw;
  return { bytes: Buffer.byteLength(capped, 'utf8'), sha256: sha256Of(Buffer.from(capped, 'utf8')) };
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const all = walk(dir, []);
  const dash = all.filter((f) => !f.includes('screenshots'));
  const shots = all.filter((f) => f.includes('screenshots'));
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: { files: dash.map((f) => f.slice(dir.length + 1)), bytes: dash.reduce((a, f) => a + bytesOf(f), 0) },
    screenshots: { files: shots.map((f) => f.slice(dir.length + 1)), bytes: shots.reduce((a, f) => a + bytesOf(f), 0) },
    text: textOf(dir, caps),
  };
  return JSON.stringify(dossier);
}
