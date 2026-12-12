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
//                            JSON bytes: the screenshots plus a text of the page's source

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes: number; screenshots?: { max: number; max_bytes: number }; dashboard?: { max_files: number; max_bytes: number } }

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

function readText(path: string): string {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

function walk(dir: string, out: string[] = []): string[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (isFile(p)) out.push(p);
  }
  return out;
}

function bytes(s: string): number { return Buffer.byteLength(s, 'utf8'); }

function sha(s: string): string {
  return require('node:crypto').createHash('sha256').update(s, 'utf8').digest('hex');
}

export function buildDossier(dir: string, caps: Caps): string {
  const files = walk(dir);
  const screenshots = files.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
  const dashboardFiles = files.filter((f) => !/\.(png|jpe?g|webp|gif)$/i.test(f));
  const text = dashboardFiles.slice(0, 200).map((f) => readText(f)).join('\n');
  const shots = screenshots.slice(0, caps.screenshots?.max ?? 4).map((f) => ({
    name: f.slice(dir.length + 1),
    bytes: statSync(f).size,
    sha256: sha(readFileSync(f)),
  }));
  const dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: {
      files: dashboardFiles.slice(0, caps.dashboard?.max_files ?? 400).map((f) => ({
        name: f.slice(dir.length + 1),
        bytes: statSync(f).size,
        sha256: sha(readFileSync(f)),
      })),
      text_bytes: bytes(text),
      text_sha256: sha(text),
    },
    screenshots: shots,
    caps,
  };
  return JSON.stringify(dossier, null, 2);
}
