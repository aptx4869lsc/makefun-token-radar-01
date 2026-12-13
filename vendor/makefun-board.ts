// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  image_name?: RegExp;
}

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const files = walk(dir);
  const screenshots = files.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
  const pages = files.filter((f) => /\.html?$/i.test(f));
  const text = pages.map(readText).join('\n').slice(0, caps.text_max_bytes);
  const dossier = {
    version: 1,
    screenshots: screenshots.map((f) => ({ path: f, bytes: statSync(f).size })),
    page_text: text,
  };
  return JSON.stringify(dossier);
}
