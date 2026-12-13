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

function readImage(p: string): { bytes: number; sha256: string } | null {
  try {
    const buf = readFileSync(p);
    return { bytes: buf.length, sha256: sha256(buf) };
  } catch {
    return null;
  }
}

function sha256(buf: Buffer): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(buf).digest('hex');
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

export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const files = walk(dir, []);
  const screenshots = files
    .filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f))
    .slice(0, caps ? 4 : 0)
    .map((f) => ({ path: f, ...(readImage(f) ?? { bytes: 0, sha256: '' }) }));
  const text = files
    .filter((f) => /\.(html?|css|js|ts|json|md)$/i.test(f))
    .map((f) => ({ path: f, bytes: Buffer.byteLength(readText(f)) }))
    .filter((f) => f.bytes <= caps.text_max_bytes);
  return JSON.stringify({ screenshots, text }, null, 2);
}
