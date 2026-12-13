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
}

export interface Dossier {
  screenshots: { name: string; bytes: number }[];
  text: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isFile()) out.push(name);
  }
  return out.sort();
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const shots: { name: string; bytes: number }[] = [];
  const caps2 = caps.screenshots || { max: 4, max_bytes: 524288 };
  const shotDir = join(dir, 'screenshots');
  if (existsSync(shotDir)) {
    for (const name of listFiles(shotDir)) {
      if (shots.length >= caps2.max) break;
      const bytes = statSync(join(shotDir, name)).size;
      if (bytes > caps2.max_bytes) continue;
      shots.push({ name, bytes });
    }
  }
  const parts: string[] = [];
  for (const name of listFiles(dir)) {
    if (name === 'dossier.json') continue;
    const p = join(dir, name);
    if (statSync(p).isFile()) parts.push(`--- ${name} ---\n${readText(p)}`);
  }
  const text = parts.join('\n').slice(0, caps.text_max_bytes);
  return { screenshots: shots, text };
}

import { existsSync } from 'node:fs';
