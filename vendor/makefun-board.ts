// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install. Copy it to
// vendor/makefun-board.ts in your repository (a copy anywhere else counts as lines you wrote) and import it:
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  dashboard?: { max_files: number; max_bytes: number };
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  dashboard: { files: string[]; bytes: number };
  screenshots: { files: string[]; bytes: number };
  text: { bytes: number; sha256: string };
}

function sha256Hex(input: string): string {
  const bytes = Buffer.from(input, 'utf8');
  // Node 22 exposes the WebCrypto digest as a promise; use the sync hash to keep the file erasable.
  // The platform's Node 22 has node:crypto createHash; import lazily so this file stays dependency-free.
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}

function listFiles(dir: string, caps?: { max_files: number; max_bytes: number }): { files: string[]; bytes: number } {
  const out: string[] = [];
  let bytes = 0;
  if (!existsSync(dir)) return { files: out, bytes };
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (!st.isFile()) continue;
    if (caps && out.length >= caps.max_files) break;
    out.push(name);
    bytes += st.size;
    if (caps && bytes > caps.max_bytes) break;
  }
  return { files: out, bytes };
}

import { existsSync } from 'node:fs';

export function buildDossier(dir: string, caps: DossierCaps): string {
  const dash = listFiles(join(dir, 'dashboard'), caps.dashboard);
  const shots = listFiles(join(dir, 'screenshots'), caps.screenshots);
  const parts: string[] = [];
  for (const name of dash.files) parts.push(`--- dashboard/${name} ---\n${readFileSync(join(dir, 'dashboard', name), 'utf8')}`);
  for (const name of shots.files) parts.push(`--- screenshots/${name} ---\n[image ${name}]`);
  const text = parts.join('\n');
  const truncated = Buffer.byteLength(text, 'utf8') > caps.text_max_bytes
    ? Buffer.from(text, 'utf8').subarray(0, caps.text_max_bytes).toString('utf8')
    : text;
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: dash,
    screenshots: shots,
    text: { bytes: Buffer.byteLength(truncated, 'utf8'), sha256: sha256Hex(truncated) },
  };
  return JSON.stringify(dossier);
}
