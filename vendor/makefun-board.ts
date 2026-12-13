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

function walk(dir: string, out: string[]): string[] {
  if (!exists(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function exists(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const files = walk(dir, []);
  const screenshots = files.filter((f) => isImage(f));
  const text = files.filter((f) => !isImage(f));
  const shots: string[] = [];
  for (const f of screenshots.slice(0, caps.screenshots?.max ?? 4)) {
    const size = statSync(f).size;
    if (size <= (caps.screenshots?.max_bytes ?? 524_288)) shots.push(f);
  }
  const parts: string[] = [];
  for (const f of text) {
    const body = readFileSync(f, 'utf8');
    if (Buffer.byteLength(body) > caps.text_max_bytes) continue;
    parts.push(`--- ${f} ---\n${body}`);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: shots,
    text: parts.join('\n\n').slice(0, caps.text_max_bytes)
  };
  return JSON.stringify(dossier);
}
