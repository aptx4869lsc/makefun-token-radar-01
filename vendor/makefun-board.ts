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

interface Caps { text_max_bytes: number; }

function readDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...readDir(p));
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: Caps): string {
  const files = readDir(dir).filter((p) => !p.endsWith('.js')).sort();
  const screenshots = files.filter((p) => /\.(png|jpe?g|webp|gif)$/i.test(p));
  const text = files.filter((p) => !/\.(png|jpe?g|webp|gif)$/i.test(p))
    .map((p) => `--- ${p} ---\n${readFileSync(p, 'utf8')}`).join('\n');
  const truncated = Buffer.byteLength(text) > caps.text_max_bytes;
  const body = truncated ? text.slice(0, caps.text_max_bytes) : text;
  return JSON.stringify({
    schema: 'makefun/dossier/v1',
    screenshots: screenshots.map((p) => ({ path: p, bytes: statSync(p).size })),
    text: body,
    text_truncated: truncated,
  });
}
