// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install. Copy it to
// vendor/makefun-board.ts in your repository (a copy anywhere else counts as lines you wrote) and import it:
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                           JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number }; dashboard?: { max_files?: number; max_bytes?: number } }): string {
  const textCap = caps.text_max_bytes ?? 65536;
  const shots: string[] = [];
  const files: string[] = [];
  try {
    for (const p of walk(join(dir, 'screenshots'), [])) {
      if (shots.length >= (caps.screenshots?.max ?? 4)) break;
      const b = statSync(p).size;
      if (b > (caps.screenshots?.max_bytes ?? 524288)) continue;
      shots.push(p);
    }
  } catch {}
  try {
    for (const p of walk(join(dir, 'dashboard'), [])) {
      if (files.length >= (caps.dashboard?.max_files ?? 400)) break;
      if (statSync(p).size > (caps.dashboard?.max_bytes ?? 4194304)) continue;
      files.push(p);
    }
  } catch {}
  const texts: Record<string, string> = {};
  for (const p of files) {
    if (p.endsWith('.html') || p.endsWith('.css') || p.endsWith('.js')) {
      texts[p] = readText(p).slice(0, textCap);
    }
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: shots.map((p) => ({ path: p, bytes: statSync(p).size })),
    dashboard_files: files.map((p) => ({ path: p, bytes: statSync(p).size })),
    texts,
  };
  return JSON.stringify(dossier);
}
