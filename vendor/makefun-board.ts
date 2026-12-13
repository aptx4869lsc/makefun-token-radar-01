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

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

export interface DossierOptions { text_max_bytes?: number }

export function buildDossier(dir: string, options: DossierOptions = {}): string {
  const textCap = options.text_max_bytes ?? TEXT_MAX_BYTES;
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const text: string[] = [];
  let textBytes = 0;

  const walk = (rel: string): void => {
    const abs = join(dir, rel);
    if (!statSync(abs).isDirectory()) return;
    for (const name of readdirSync(abs)) {
      if (name.startsWith('.')) continue;
      const child = rel ? `${rel}/${name}` : name;
      const childAbs = join(dir, child);
      if (statSync(childAbs).isDirectory()) walk(child);
      else files.push({ path: child, bytes: statSync(childAbs).size, sha256: sha256File(childAbs) });
    }
  };
  walk('');

  for (const file of files) {
    if (file.path.startsWith('screenshots/')) continue;
    if (file.bytes > textCap) continue;
    try {
      const body = readFileSync(join(dir, file.path), 'utf8');
      if (textBytes + Buffer.byteLength(body) > textCap) continue;
      text.push(`// ${file.path}\n${body}`);
      textBytes += Buffer.byteLength(body);
    } catch {
      // binary or unreadable: skip
    }
  }

  return `${JSON.stringify({
    schema: 'makefun/dossier/v1',
    files,
    text: text.join('\n'),
  })}\n`;
}

function sha256File(path: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
