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
  version: string;
  screenshots: { name: string; bytes: number }[];
  text: string;
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readTextSafe(path: string, cap: number): string {
  try {
    const buf = readFileSync(path);
    return buf.subarray(0, cap).toString('utf8');
  } catch {
    return '';
  }
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const shots: { name: string; bytes: number }[] = [];
  const dashboardDir = join(dir, 'dashboard');
  try {
    for (const name of readdirSync(dashboardDir)) {
      if (name.startsWith('.')) continue;
      const p = join(dashboardDir, name);
      if (!statSync(p).isFile()) continue;
      const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
      if (IMAGE_EXT.has(ext) && IMAGE_NAME.test(name)) {
        shots.push({ name, bytes: statSync(p).size });
      }
    }
  } catch {
    // no dashboard dir
  }
  const screenshotsDir = join(dir, 'screenshots');
  try {
    for (const name of readdirSync(screenshotsDir)) {
      if (name.startsWith('.')) continue;
      const p = join(screenshotsDir, name);
      if (!statSync(p).isFile()) continue;
      const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
      if (IMAGE_EXT.has(ext) && IMAGE_NAME.test(name)) {
        shots.push({ name, bytes: statSync(p).size });
      }
    }
  } catch {
    // no screenshots dir
  }
  const textParts: string[] = [];
  for (const name of ['index.html', 'app.css', 'app.js']) {
    const p = join(dashboardDir, name);
    try {
      textParts.push(readTextSafe(p, caps.text_max_bytes));
    } catch {
      // missing file
    }
  }
  return {
    version: 'makefun/dossier/v1',
    screenshots: shots,
    text: textParts.join('\n---\n'),
  };
}
