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

export function buildDossier(dir: string, caps: DossierCaps): string {
  const dashDir = join(dir, 'dashboard');
  const shotsDir = join(dir, 'screenshots');
  const files: string[] = [];
  const screenshots: string[] = [];
  const text: string[] = [];

  const collect = (d: string, label: string) => {
    if (!existsSync(d)) return;
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) continue;
      const rel = `${label}/${name}`;
      files.push(rel);
      const bytes = st.size;
      if (label === 'screenshots') {
        screenshots.push({ name, bytes });
      } else {
        text.push(`--- ${rel} (${bytes} bytes) ---\n${readFileSync(p, 'utf8')}`);
      }
    }
  };

  collect(dashDir, 'dashboard');
  collect(shotsDir, 'screenshots');

  const textBlob = text.join('\n\n');
  const truncated = Buffer.byteLength(textBlob, 'utf8') > caps.text_max_bytes
    ? Buffer.from(textBlob, 'utf8').subarray(0, caps.text_max_bytes).toString('utf8')
    : textBlob;

  const dossier = {
    generated: 'token-radar-01',
    files,
    screenshots: screenshots.slice(0, caps.screenshots?.max ?? 4),
    text: truncated,
  };
  return JSON.stringify(dossier, null, 2);
}

function existsSync(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}
