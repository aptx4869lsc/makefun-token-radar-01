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

interface Caps { text_max_bytes: number; screenshot_caps?: { max: number; max_bytes: number } }

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.'));
  } catch {
    return [];
  }
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

export function buildDossier(dir: string, caps: Caps): string {
  const screenshots: Array<{ name: string; bytes: number }> = [];
  const shotsDir = join(dir, 'screenshots');
  try {
    for (const name of listFiles(shotsDir)) {
      const p = join(shotsDir, name);
      if (!statSync(p).isFile() || !isImage(name)) continue;
      screenshots.push({ name, bytes: statSync(p).size });
    }
  } catch { /* no screenshots dir */ }

  const texts: Array<{ name: string; text: string }> = [];
  for (const name of listFiles(join(dir, 'dashboard'))) {
    const p = join(join(dir, 'dashboard'), name);
    if (!statSync(p).isFile()) continue;
    if (!/\.(html?|css|js)$/i.test(name)) continue;
    texts.push({ name, text: readText(p) });
  }

  const page = texts.find((t) => /^index\.html?$/i.test(t.name));
  const body = page ? page.text : '';
  const text = texts.map((t) => `=== ${t.name} ===\n${t.text}`).join('\n');

  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: {
      bytes: Buffer.byteLength(text, 'utf8'),
      body,
    },
  };

  void caps;
  return `${JSON.stringify(dossier)}\n`;
}
