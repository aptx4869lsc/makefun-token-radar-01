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
//
// Vendored from the kit; do not edit.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number } }

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function existsSync(p: string): boolean {
  try { statSync(p); return true; } catch { return false; }
}

export function buildDossier(dir: string, caps: Caps = {}): string {
  const textMax = caps.text_max_bytes ?? 65_536;
  const files = walk(dir);
  const screenshots = files.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
  const texts: Record<string, string> = {};
  for (const f of files) {
    if (screenshots.includes(f)) continue;
    if (Buffer.byteLength(readFileSync(f)) > textMax) continue;
    texts[f] = readText(f);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: screenshots.map((f) => ({ path: f, bytes: statSync(f).size })),
    texts,
  };
  return `${JSON.stringify(dossier)}\n`;
}
