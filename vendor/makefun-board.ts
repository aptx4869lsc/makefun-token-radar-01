// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only,
// erasable TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

export interface Dossier {
  version: 1;
  dashboard: { files: string[] };
  screenshots: { name: string; bytes: number }[];
  text: string;
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isFile()) out.push(name);
  }
  return out.sort();
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const dashboardDir = join(dir, 'dashboard');
  const shotDir = join(dir, 'screenshots');
  const capsOut = caps.screenshot_caps ?? { max: 4, max_bytes: 524_288 };
  const files = dashboardDir ? listFiles(dashboardDir) : [];
  const screenshots: { name: string; bytes: number }[] = [];
  if (shotDir) {
    for (const name of listFiles(shotDir)) {
      const bytes = statSync(join(shotDir, name)).size;
      screenshots.push({ name, bytes });
    }
  }
  screenshots.sort((a, b) => a.name.localeCompare(b.name));
  if (screenshots.length > capsOut.max) {
    screenshots.length = capsOut.max;
  }
  const parts: string[] = [];
  for (const name of files) {
    if (name === 'index.html' || name.endsWith('.css') || name.endsWith('.js')) {
      parts.push(`--- ${name} ---\n${readText(join(dashboardDir, name))}`);
    }
  }
  const text = parts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    throw new Error(`dossier text exceeds ${caps.text_max_bytes} bytes`);
  }
  return {
    version: 1,
    dashboard: { files },
    screenshots,
    text,
  };
}
