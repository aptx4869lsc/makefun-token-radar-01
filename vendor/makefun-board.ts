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

function readText(p: string, cap: number): string {
  try {
    const b = readFileSync(p);
    return b.length > cap ? b.slice(0, cap).toString('utf8') : b.toString('utf8');
  } catch {
    return '';
  }
}

function walk(dir: string, out: string[]): string[] {
  try {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p, out);
      else if (st.isFile()) out.push(p);
    }
  } catch {}
  return out;
}

export function buildDossier(dir: string, caps: { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number }; dashboard?: { max_files?: number; max_bytes?: number } }): string {
  const textCap = caps.text_max_bytes ?? 65536;
  const files = walk(dir, []).sort();
  const screenshots: string[] = [];
  const dashboardFiles: string[] = [];
  for (const f of files) {
    const base = f.slice(dir.length + 1).split('/')[0];
    if (base === 'screenshots') screenshots.push(f);
    else dashboardFiles.push(f);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: dashboardFiles.slice(0, caps.dashboard?.max_files ?? 400).map((f) => ({
      path: f.slice(dir.length + 1),
      bytes: statSync(f).size,
      text: readText(f, textCap),
    })),
    screenshots: screenshots.slice(0, caps.screenshots?.max ?? 4).map((f) => ({
      path: f.slice(dir.length + 1),
      bytes: statSync(f).size,
    })),
  };
  return JSON.stringify(dossier);
}
