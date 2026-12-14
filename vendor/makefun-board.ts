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
  max?: number;
  max_bytes?: number;
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: { name: string; bytes: number }[];
  text: string;
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

function readText(file: string, cap: number): string {
  const raw = readFileSync(file, 'utf8');
  return raw.length > cap ? raw.slice(0, cap) : raw;
}

function collect(dir: string, into: string[], prefix: string): void {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      collect(full, into, prefix + name + '/');
      continue;
    }
    if (statSync(full).isFile()) into.push(prefix + name);
  }
}

export function buildDossier(dir: string, caps: DossierCaps = { text_max_bytes: 65_536 }): string {
  const files: string[] = [];
  collect(dir, files, '');
  files.sort();

  const screenshots = files
    .filter((name) => IMAGE_EXT.has(extname(name)))
    .map((name) => {
      const full = join(dir, name);
      return { name, bytes: statSync(full).size };
    });

  const text = files
    .filter((name) => !IMAGE_EXT.has(extname(name)))
    .map((name) => `=== ${name} ===\n${readText(join(dir, name), caps.text_max_bytes)}`)
    .join('\n');

  const dossier: Dossier = { schema: 'makefun/dossier/v1', screenshots, text };
  return JSON.stringify(dossier);
}

function extname(name: string): string {
  const at = name.lastIndexOf('.');
  return at < 0 ? '' : name.slice(at).toLowerCase();
}
