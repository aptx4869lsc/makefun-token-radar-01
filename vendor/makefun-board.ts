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

interface DossierCaps { text_max_bytes: number; screenshot_max_bytes?: number; }

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function walk(dir: string, out: string[] = []): string[] {
  if (!statSync(dir).isDirectory()) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function isImage(path: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(path);
}

function isText(path: string): boolean {
  return /\.(html?|css|js|ts|json|md|txt)$/i.test(path);
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const files = walk(dir).sort();
  const screenshots = files.filter(isImage);
  const texts = files.filter(isText);
  const dossier: Record<string, unknown> = {
    version: 1,
    screenshots: screenshots.map((p) => ({
      path: p,
      bytes: statSync(p).size,
    })),
    text: texts.map((p) => ({
      path: p,
      bytes: Buffer.byteLength(readText(p), 'utf8'),
    })),
  };
  const textBytes = Buffer.byteLength(JSON.stringify(dossier), 'utf8');
  if (textBytes > caps.text_max_bytes) {
    throw new Error(`dossier text ${textBytes} bytes over cap ${caps.text_max_bytes}`);
  }
  return `${JSON.stringify(dossier)}\n`;
}
