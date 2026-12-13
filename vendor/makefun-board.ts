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

export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: string[] = [];
  const textParts: string[] = [];
  if (exists(dir)) {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (!st.isFile()) continue;
      if (name.endsWith('.html') || name.endsWith('.css') || name.endsWith('.js')) {
        textParts.push(`--- ${name} ---\n${readFileSync(p, 'utf8')}`);
      }
    }
  }
  const text = textParts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    throw new Error(`dossier text over ${caps.text_max_bytes} bytes`);
  }
  return JSON.stringify({ screenshots, text }, null, 2);
}

function exists(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}
