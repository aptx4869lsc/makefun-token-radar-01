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

interface Caps { text_max_bytes: number; screenshot_caps?: { max: number; max_bytes: number }; image_name?: RegExp }

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isFile()) out.push(full);
  }
  return out.sort();
}

function screenshotText(name: string, bytes: number): string {
  return `screenshot ${name} (${bytes} bytes)\n`;
}

function pageText(dir: string): string {
  const parts: string[] = [];
  for (const file of listFiles(dir)) {
    const name = file.slice(dir.length + 1);
    if (name === 'index.html' || name === 'app.css' || name === 'app.js') {
      parts.push(`--- ${name} ---\n${readText(file)}`);
    }
  }
  return parts.join('\n');
}

export function buildDossier(dir: string, caps: Caps): string {
  const screenshots: string[] = [];
  const shotsDir = join(dir, 'screenshots');
  try {
    for (const file of listFiles(shotsDir)) {
      const name = file.slice(shotsDir.length + 1);
      const bytes = statSync(file).size;
      screenshots.push(screenshotText(name, bytes));
    }
  } catch { /* no screenshots directory */ }
  const text = pageText(join(dir, 'dashboard'));
  const dossier = {
    schema: 'makefun/dossier/v1',
    text_max_bytes: caps.text_max_bytes,
    screenshots: screenshots,
    text: text.slice(0, caps.text_max_bytes)
  };
  return `${JSON.stringify(dossier)}\n`;
}
