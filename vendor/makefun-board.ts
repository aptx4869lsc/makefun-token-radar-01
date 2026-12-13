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
  const dashDir = join(dir, 'dashboard');
  if (existsSync(dashDir)) {
    for (const name of readdirSync(dashDir)) {
      if (name.startsWith('.')) continue;
      const p = join(dashDir, name);
      if (!statSync(p).isFile()) continue;
      screenshots.push(name);
    }
  }
  const text = screenshots.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    throw new Error('dossier text over cap');
  }
  const doc = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text,
  };
  return JSON.stringify(doc);
}

function existsSync(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}
