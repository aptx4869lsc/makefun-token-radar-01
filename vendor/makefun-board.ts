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
  screenshots: { name: string; bytes: number; sha256: string }[];
  text: { bytes: number; sha256: string };
}

function sha256(buf: Buffer): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(buf).digest('hex');
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(name);
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const shots: Dossier['screenshots'] = [];
  const textParts: string[] = [];
  const seen = new Set<string>();

  const walk = (rel: string) => {
    const abs = join(dir, rel);
    if (!statSync(abs).isDirectory()) return;
    for (const name of readdirSync(abs)) {
      if (name.startsWith('.')) continue;
      const next = rel ? rel + '/' + name : name;
      walk(next);
    }
  };
  walk('');

  const files = readdirSync(dir).filter((n) => !n.startsWith('.'));
  for (const name of files) {
    const abs = join(dir, name);
    if (!statSync(abs).isFile()) continue;
    const buf = readFileSync(abs);
    if (isImage(name)) {
      if (shots.length >= (caps.screenshots?.max ?? 4)) continue;
      if (buf.length > (caps.screenshots?.max_bytes ?? 524_288)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      shots.push({ name, bytes: buf.length, sha256: sha256(buf) });
    } else if (name.endsWith('.html') || name.endsWith('.js') || name.endsWith('.css')) {
      textParts.push(`=== ${name} ===\n${buf.toString('utf8')}`);
    }
  }

  const text = textParts.join('\n');
  const textBuf = Buffer.from(text, 'utf8');
  const truncated = textBuf.subarray(0, caps.text_max_bytes);
  return {
    screenshots: shots,
    text: { bytes: truncated.length, sha256: sha256(truncated) },
  };
}
