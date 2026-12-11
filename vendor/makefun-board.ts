// make.fun dossier builder (vendored): canonical dossier JSON of a dashboard directory.
export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
  image_name: RegExp;
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: string[];
  text: string;
  text_bytes: number;
  caps: DossierCaps;
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(p: string): string {
  return readFileSync(p, 'utf8');
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const dashDir = join(dir, 'dashboard');
  const shotsDir = join(dir, 'screenshots');
  const screenshots: string[] = [];

  if (statSyncSafe(shotsDir)) {
    for (const name of readdirSync(shotsDir).sort()) {
      if (name.startsWith('.')) continue;
      const p = join(shotsDir, name);
      if (!statSync(p).isFile()) continue;
      if (!caps.image_name.test(name)) continue;
      screenshots.push(name);
    }
  }

  const parts: string[] = [];
  if (statSyncSafe(dashDir)) {
    for (const name of readdirSync(dashDir).sort()) {
      if (name.startsWith('.')) continue;
      const p = join(dashDir, name);
      if (!statSync(p).isFile()) continue;
      if (name.endsWith('.html') || name.endsWith('.css') || name.endsWith('.js')) {
        parts.push(`=== ${name} ===\n${readText(p)}`);
      }
    }
  }

  const text = parts.join('\n');
  const bytes = Buffer.byteLength(text, 'utf8');
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text,
    text_bytes: bytes,
    caps,
  };
  return `${JSON.stringify(dossier)}\n`;
}

function statSyncSafe(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
