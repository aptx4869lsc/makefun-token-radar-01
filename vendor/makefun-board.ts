// make.fun dossier builder: canonical JSON of the dashboard directory.

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

export interface Dossier {
  version: string;
  screenshots: string[];
  text: string;
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const shots: string[] = [];
  const parts: string[] = [];
  const dashDir = join(dir, 'dashboard');
  if (statSync(dashDir).isDirectory()) {
    for (const name of readdirSync(dashDir).sort()) {
      if (name.startsWith('.')) continue;
      const src = join(dashDir, name);
      if (statSync(src).isFile()) {
        parts.push(`--- ${name} ---\n${readText(src)}`);
      }
    }
  }
  const shotsDir = join(dir, 'screenshots');
  if (statSync(shotsDir).isDirectory()) {
    for (const name of readdirSync(shotsDir).sort()) {
      if (name.startsWith('.')) continue;
      const src = join(shotsDir, name);
      if (statSync(src).isFile()) {
        shots.push(name);
        parts.push(`--- screenshot: ${name} ---`);
      }
    }
  }
  const text = parts.join('\n').slice(0, caps.text_max_bytes);
  return { version: 'makefun/dossier/v1', screenshots: shots, text };
}
