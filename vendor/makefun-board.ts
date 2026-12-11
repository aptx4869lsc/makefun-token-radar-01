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

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(dir: string, name: string): string {
  const file = join(dir, name);
  if (!existsSync(file)) return '';
  return readFileSync(file, 'utf8');
}

function screenshots(dir: string, caps: DossierCaps): string[] {
  const out: string[] = [];
  const file = join(dir, '..', 'screenshots');
  if (!existsSync(file)) return out;
  for (const name of readdirSync(file).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(file, name);
    if (!statSync(src).isFile()) continue;
    if (!caps.image_name.test(name)) continue;
    out.push(name);
  }
  return out.slice(0, caps.screenshot_caps.max);
}

export function buildDossier(dashboardDir: string, caps: DossierCaps): Dossier {
  const parts = ['index.html', 'app.css', 'app.js']
    .map((name) => readText(dashboardDir, name))
    .filter((text) => text.length > 0);
  const text = parts.join('\n---\n');
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: screenshots(dashboardDir, caps),
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
    caps,
  };
  return dossier;
}
