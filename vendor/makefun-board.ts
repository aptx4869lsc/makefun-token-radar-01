// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number } }

function textOf(dir: string): string {
  const parts: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p).isFile()) continue;
    if (!/\.(html|css|js)$/.test(name)) continue;
    parts.push(`--- ${name} ---\n${readFileSync(p, 'utf8')}`);
  }
  return parts.join('\n');
}

export function buildDossier(dir: string, caps: Caps = {}): object {
  const text = textOf(dir);
  const shots: string[] = [];
  const shotBytes: Record<string, number> = {};
  const maxShots = caps.screenshots?.max ?? 0;
  const maxBytes = caps.screenshots?.max_bytes ?? 0;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p).isFile()) continue;
    if (!/\.(png|jpe?g|webp|svg)$/i.test(name)) continue;
    const bytes = statSync(p).size;
    shotBytes[name] = bytes;
    if (maxShots > 0 && shots.length < maxShots && (maxBytes === 0 || bytes <= maxBytes)) shots.push(name);
  }
  return {
    schema: 'makefun/dossier/v1',
    dashboard: {
      files: readdirSync(dir).filter((n) => !n.startsWith('.')),
      text_bytes: Buffer.byteLength(text, 'utf8'),
      text_sha256: sha256(text),
      screenshots: shots.map((n) => ({ name: n, bytes: shotBytes[n] })),
    },
  };
}

function sha256(s: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(s, 'utf8').digest('hex');
}
