// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
}

export interface Dossier {
  screenshots: string[];
  text: string;
}

function readText(dir: string, caps: DossierCaps): string {
  const parts: string[] = [];
  const walk = (rel: string): void => {
    const abs = `${dir}/${rel}`;
    const entries = readDirSafe(abs);
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const child = rel ? `${rel}/${name}` : name;
      const childAbs = `${dir}/${child}`;
      if (isDir(childAbs)) {
        walk(child);
      } else if (isFile(childAbs)) {
        const bytes = readBytes(childAbs);
        if (bytes.length > caps.text_max_bytes) continue;
        parts.push(`=== ${child} (${bytes.length} bytes) ===\n${new TextDecoder().decode(bytes)}`);
      }
    }
  };
  walk('');
  return parts.join('\n');
}

import { readdirSync, statSync, readFileSync } from 'node:fs';

function readDirSafe(p: string): string[] {
  try { return readdirSync(p); } catch { return []; }
}
function isDir(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}
function readBytes(p: string): Buffer {
  return readFileSync(p);
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const text = readText(dir, caps);
  const dossier: Dossier = { screenshots: [], text };
  return `${JSON.stringify(dossier)}\n`;
}
