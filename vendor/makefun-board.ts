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
  text: string;
  screenshots: { name: string; bytes: number }[];
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/**
 * Build the dossier the judge reads: a text of the dashboard's source plus
 * the screenshots shipped beside it. Returns a plain object; the caller
 * serializes it.
 */
export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const screenshots: { name: string; bytes: number }[] = [];
  const textParts: string[] = [];

  const dashDir = join(dir, 'dashboard');
  if (existsSync(dashDir)) {
    for (const name of readdirSync(dashDir)) {
      if (name.startsWith('.')) continue;
      const full = join(dashDir, name);
      if (!statSync(full).isFile()) continue;
      const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
      if (IMAGE_EXT.has(ext)) {
        const bytes = statSync(full).size;
        if (caps.screenshot_caps && (screenshots.length >= caps.screenshot_caps.max || bytes > caps.screenshot_caps.max_bytes)) {
          continue;
        }
        screenshots.push({ name, bytes });
      } else {
        textParts.push(`=== ${name} ===\n${readFileSync(full, 'utf8')}`);
      }
    }
  }

  const text = textParts.join('\n').slice(0, caps.text_max_bytes);
  return { version: 'makefun/dossier/v1', text, screenshots };
}

function existsSync(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}
