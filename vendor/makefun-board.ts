// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface DossierCaps {
  text_max_bytes?: number;
  screenshot_caps?: { max?: number; max_bytes?: number };
}

interface Dossier {
  version: 1;
  screenshots: string[];
  text: string;
}

function readText(file: string, cap: number): string {
  try {
    const raw = readFileSync(file, 'utf8');
    return raw.length > cap ? raw.slice(0, cap) : raw;
  } catch {
    return '';
  }
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((n) => !n.startsWith('.'))
      .filter((n) => statSync(join(dir, n)).isFile())
      .sort();
  } catch {
    return [];
  }
}

export function buildDossier(dir: string, caps: DossierCaps = {}): Dossier | string {
  const textMax = caps.text_max_bytes ?? 65_536;
  const shots: string[] = [];
  const dashDir = join(dir, 'dashboard');
  for (const name of listFiles(dashDir)) {
    shots.push(`dashboard/${name}: ${readText(join(dashDir, name), textMax)}`);
  }
  const shotsDir = join(dir, 'screenshots');
  for (const name of listFiles(shotsDir)) {
    shots.push(`screenshots/${name}: ${readText(join(shotsDir, name), textMax)}`);
  }
  const dossier: Dossier = { version: 1, screenshots: shots, text: shots.join('\n') };
  return JSON.stringify(dossier, null, 2);
}
