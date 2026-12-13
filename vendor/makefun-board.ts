// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

function walk(dir: string, out: string[]): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
}

export interface DossierCaps { text_max_bytes: number }

export function buildDossier(dir: string, caps: DossierCaps): string {
  const files: string[] = [];
  walk(dir, files);
  const screenshots = files
    .filter((p) => /\.(png|jpe?g|webp|gif)$/i.test(p))
    .slice(0, caps && caps.max ? 4 : 0)
    .map((p) => ({ path: p, bytes: statSync(p).size }));
  const text = files
    .filter((p) => /\.(html?|css|js|json)$/i.test(p))
    .sort()
    .map((p) => `--- ${p} ---\n${readText(p).slice(0, caps.text_max_bytes)}`)
    .join('\n');
  const dossier = { screenshots, text };
  return JSON.stringify(dossier);
}
