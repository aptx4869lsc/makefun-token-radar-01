// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// buildDossier(dir, caps) returns canonical JSON bytes describing the dashboard directory:
// the screenshots plus a text of the page's source, sized to the text cap.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  dashboard?: { max_files: number; max_bytes: number };
}

export interface DossierFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface Dossier {
  generated: string;
  dashboard: DossierFile[];
  screenshots: DossierFile[];
  text: string;
  text_bytes: number;
}

function sha256Of(bytes: Buffer): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}

function walk(dir: string, out: DossierFile[] = []): DossierFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    let st: import('node:fs').Stats;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, out);
    else if (st.isFile()) {
      const bytes = readFileSync(full);
      out.push({ name: full, bytes: bytes.length, sha256: sha256Of(bytes) });
    }
  }
  return out;
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(name);
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const all = walk(dir);
  const dashboard = all.filter((f) => !isImage(f.name));
  const screenshots = all.filter((f) => isImage(f.name));
  const textParts: string[] = [];
  let textBytes = 0;
  for (const f of dashboard) {
    if (textBytes >= caps.text_max_bytes) break;
    const body = readFileSync(f.name, 'utf8');
    const slice = body.slice(0, Math.max(0, caps.text_max_bytes - textBytes));
    textParts.push(`--- ${f.name} (${f.bytes} bytes) ---\n${slice}`);
    textBytes += Buffer.byteLength(slice, 'utf8');
  }
  const dossier: Dossier = {
    generated: 'token-radar-01',
    dashboard: dashboard.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256 })),
    screenshots: screenshots.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256 })),
    text: textParts.join('\n'),
    text_bytes: textBytes,
  };
  return JSON.stringify(dossier, null, 1);
}
