// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The scorer runs this same file, byte for byte, on what you hand in, and requires the dossier.json
// your program writes to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes: number; screenshot?: { max: number; max_bytes: number } }

function readText(p: string): string {
  return readFileSync(p, 'utf8');
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function shaLike(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function buildDossier(dir: string, caps: Caps): string {
  const files = walk(dir, []).sort();
  const screenshots: string[] = [];
  const textParts: string[] = [];
  for (const p of files) {
    const base = p.slice(dir.length + 1).replace(/\\/g, '/');
    if (/\.(png|jpe?g|gif|webp|svg)$/i.test(base)) {
      const bytes = readFileSync(p);
      if (screenshots.length < (caps.screenshot?.max ?? 4) && bytes.length <= (caps.screenshot?.max_bytes ?? 524288)) {
        screenshots.push(base);
      }
      continue;
    }
    const text = readText(p);
    if (Buffer.byteLength(text) <= caps.text_max_bytes) textParts.push(`=== ${base} ===\n${text}`);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: textParts.join('\n'),
    digest: shaLike(textParts.join('\n') + screenshots.join(',')),
  };
  return JSON.stringify(dossier, null, 1);
}
