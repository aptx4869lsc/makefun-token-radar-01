// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The scorer runs this same file, byte for byte, on what you hand in, and requires the dossier.json
// your program writes to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes: number }

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(dir: string, out: string[]): string[] {
  if (!statSync(dir).isDirectory()) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, out);
    else out.push(full);
  }
  return out;
}

function buildDossier(dir: string, caps: Caps): string {
  const files = listFiles(dir, []);
  const screenshots: string[] = [];
  let text = '';
  for (const file of files) {
    const name = file.slice(dir.length + 1).replace(/\\/g, '/');
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      screenshots.push(name + ':' + Buffer.from(readFileSync(file)).toString('base64'));
      continue;
    }
    if (/\.(html?|css|js)$/i.test(name)) {
      text += '\n===== ' + name + ' =====\n' + readText(file);
    }
  }
  if (text.length > caps.text_max_bytes) {
    text = text.slice(0, caps.text_max_bytes);
  }
  const dossier = {
    version: 1,
    screenshots,
    text,
  };
  return JSON.stringify(dossier);
}

export { buildDossier };
