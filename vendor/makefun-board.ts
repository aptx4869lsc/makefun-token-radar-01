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

interface Caps { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number } }

function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

function readText(p: string): string {
  try { return readFileSync(p, 'utf8'); } catch { return ''; }
}

function screenshots(dir: string, caps: Caps): unknown[] {
  const out: unknown[] = [];
  const cap = caps.screenshots ?? { max: 4, max_bytes: 524288 };
  const dirPath = join(dir, 'screenshots');
  if (!isFile(dirPath)) return out;
  for (const name of readdirSync(dirPath).sort()) {
    if (out.length >= cap.max) break;
    const p = join(dirPath, name);
    if (!isFile(p)) continue;
    const bytes = readFileSync(p);
    if (bytes.length > cap.max_bytes) continue;
    out.push({ name, bytes: bytes.toString('base64') });
  }
  return out;
}

function pageText(dir: string, caps: Caps): string {
  const parts: string[] = [];
  for (const name of ['index.html', 'app.css', 'app.js']) {
    const p = join(dir, name);
    if (isFile(p)) parts.push(readFileSync(p, 'utf8'));
  }
  let text = parts.join('\n');
  const max = caps.text_max_bytes ?? 65536;
  if (Buffer.byteLength(text) > max) {
    text = text.slice(0, Math.floor(max / 2));
  }
  return text;
}

export function buildDossier(dir: string, caps: Caps = {}): string {
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: screenshots(dir, caps),
    text: pageText(dir, caps),
  };
  return JSON.stringify(dossier);
}
