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
  screenshots: { name: string; bytes: number }[];
  text: string;
}

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const files = walk(dir);
  const screenshots = files
    .filter(f => /\.(png|jpe?g|webp|gif)$/i.test(f))
    .map(f => ({ name: f, bytes: statSync(f).size }));
  const text = files
    .filter(f => /\.(html?|css|js|ts|json)$/i.test(f))
    .map(f => `=== ${f} ===\n${readText(f)}`)
    .join('\n');
  const truncated = Buffer.byteLength(text, 'utf8') > caps.text_max_bytes;
  const finalText = truncated ? Buffer.from(text, 'utf8').subarray(0, caps.text_max_bytes).toString('utf8') : text;
  return {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: finalText,
  };
}
