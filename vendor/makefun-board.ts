// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TEXT_MAX_DEFAULT = 65_536;

export interface DossierCaps { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number } }

export function buildDossier(dir: string, caps?: DossierCaps): string {
  const textMax = caps?.text_max_bytes ?? TEXT_MAX_DEFAULT;
  const shots: string[] = [];
  const dash = join(dir, 'dashboard');
  if (exists(dash)) {
    for (const name of readdirSync(dash).sort()) {
      const p = join(dash, name);
      if (isFile(p) && name.endsWith('.html')) {
        shots.push(`--- ${name} ---\n` + readFileSync(p, 'utf8').slice(0, textMax));
      }
    }
  }
  const scr = join(dir, 'screenshots');
  if (exists(scr)) {
    for (const name of readdirSync(scr).sort()) {
      const p = join(scr, name);
      if (isFile(p)) {
        shots.push(`--- screenshots/${name} (${statSync(p).size} bytes) ---`);
      }
    }
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    text: shots.join('\n\n').slice(0, textMax),
  };
  return JSON.stringify(dossier);
}

function exists(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}
function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}
