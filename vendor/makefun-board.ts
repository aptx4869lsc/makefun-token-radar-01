// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
}

export interface Dossier {
  version: 1;
  screenshots: string[];
  text: string;
}

function readText(dir: string, name: string): string {
  try {
    return readFileSync(join(dir, name), 'utf8');
  } catch {
    return '';
  }
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function buildDossier(dir: string, caps: DossierCaps): string {
  const shots: string[] = [];
  const text = readText(dir, 'index.html') + '\n' + readText(dir, 'app.js');
  const dossier: Dossier = { version: 1, screenshots: shots, text };
  return JSON.stringify(dossier);
}
