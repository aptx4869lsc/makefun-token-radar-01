// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: string[];
  text: string;
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}

function readText(dir: string, name: string): string {
  try {
    return readFileSync(join(dir, name), 'utf8');
  } catch {
    return '';
  }
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier | string {
  const shots: string[] = [];
  const parts: string[] = [];
  let total = 0;
  try {
    const entries = readdirSync(dir).sort();
    for (const name of entries) {
      const p = join(dir, name);
      const st = statSync(p);
      if (!st.isFile()) continue;
      if (isImage(name)) {
        if (caps.screenshots && (shots.length >= caps.screenshots.max || st.size > caps.screenshots.max_bytes)) continue;
        shots.push(name);
        continue;
      }
      const body = readText(dir, name);
      if (Buffer.byteLength(body) > caps.text_max_bytes) continue;
      total += Buffer.byteLength(body);
      parts.push(`--- ${name} ---\n${body}`);
    }
  } catch {
    return JSON.stringify({ schema: 'makefun/dossier/v1', screenshots: shots, text: parts.join('\n\n') });
  }
  const dossier: Dossier = { schema: 'makefun/dossier/v1', screenshots: shots, text: parts.join('\n\n') };
  return JSON.stringify(dossier, null, 2);
}
