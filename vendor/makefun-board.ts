// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

export interface Dossier {
  version: string;
  screenshots: string[];
  text: string;
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(dir: string, name: string): string {
  const p = join(dir, name);
  try {
    if (statSync(p).isFile()) return readFileSync(p, 'utf8');
  } catch {
    /* ignore */
  }
  return '';
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: string[] = [];
  try {
    for (const name of readdirSync(dir)) {
      if (/\.(png|jpe?g|webp)$/i.test(name)) screenshots.push(name);
    }
  } catch {
    /* no dir */
  }
  screenshots.sort();
  const text = readText(dir, 'index.html') + '\n' + readText(dir, 'app.js') + '\n' + readText(dir, 'app.css');
  const dossier: Dossier = { version: 'makefun/dossier/v1', screenshots, text };
  const json = JSON.stringify(dossier);
  if (Buffer.byteLength(json, 'utf8') > caps.text_max_bytes) {
    throw new Error('dossier text exceeds ' + caps.text_max_bytes + ' bytes');
  }
  return json + '\n';
}
