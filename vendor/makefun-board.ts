// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  dashboard: { files: string[] };
  screenshots: Array<{ name: string; bytes: number }>;
  text_bytes: number;
}

function walk(dir: string, out: string[] = []): string[] {
  const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs');
  const { join } = require('node:path') as typeof import('node:path');
  if (!exists(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function exists(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}

function readBytes(p: string): number {
  const { statSync } = require('node:fs') as typeof import('node:fs');
  return statSync(p).size;
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const files = walk(dir);
  const dashboardFiles = files.filter((f) => !f.includes('screenshots')).map((f) => f.replace(dir + '/', ''));
  const screenshots = files
    .filter((f) => f.includes('screenshots'))
    .slice(0, caps.screenshot_caps.max)
    .map((f) => ({ name: f.split('/').pop()!, bytes: readBytes(f) }));
  const textBytes = files.reduce((sum, f) => sum + readBytes(f), 0);
  return {
    schema: 'makefun/dossier/v1',
    dashboard: { files: dashboardFiles },
    screenshots,
    text_bytes: Math.min(textBytes, caps.text_max_bytes),
  };
}
