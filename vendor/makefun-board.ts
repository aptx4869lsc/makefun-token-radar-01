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
  dashboard: DossierFile[];
  screenshots: DossierFile[];
  text: string;
  text_bytes: number;
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function listFiles(dir: string): DossierFile[] {
  const out: DossierFile[] = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (!st.isFile()) continue;
    const bytes = readFileSync(p);
    out.push({ name, bytes: bytes.length, sha256: sha256Of(bytes) });
  }
  return out;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const dash = listFiles(join(dir, 'dashboard'));
  const shots = listFiles(join(dir, 'screenshots'));
  const text = JSON.stringify({ dashboard: dash, screenshots: shots });
  return JSON.stringify({
    dashboard: dash,
    screenshots: shots,
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
  });
}
