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
  path: string;
  bytes: number;
}

export interface Dossier {
  dashboard: DossierFile[];
  screenshots: DossierFile[];
  text: string;
}

function walk(dir: string, base: string, out: DossierFile[]): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walk(full, base, out);
    } else if (st.isFile()) {
      out.push({ path: full.slice(base.length).replace(/^[/\\]/, ''), bytes: st.size });
    }
  }
}

function isImage(name: string): boolean {
  const low = name.toLowerCase();
  return low.endsWith('.png') || low.endsWith('.jpg') || low.endsWith('.jpeg') || low.endsWith('.webp') || low.endsWith('.gif');
}

function isText(name: string): boolean {
  const low = name.toLowerCase();
  return low.endsWith('.html') || low.endsWith('.css') || low.endsWith('.js') || low.endsWith('.json') || low.endsWith('.md') || low.endsWith('.txt');
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const all: DossierFile[] = [];
  walk(dir, dir, all);
  const dashboard = all.filter((f) => !isImage(f.path));
  const screenshots = all.filter((f) => isImage(f.path));
  const parts: string[] = [];
  for (const f of dashboard) {
    if (!isText(f.path)) continue;
    try {
      parts.push(readFileSync(join(dir, f.path), 'utf8'));
    } catch {
      /* skip unreadable text */
    }
  }
  let text = parts.join('\n');
  const limit = caps.text_max_bytes;
  if (Buffer.byteLength(text, 'utf8') > limit) {
    text = Buffer.from(text, 'utf8').subarray(0, limit).toString('utf8');
  }
  const dossier: Dossier = { dashboard, screenshots, text };
  return `${JSON.stringify(dossier)}\n`;
}
