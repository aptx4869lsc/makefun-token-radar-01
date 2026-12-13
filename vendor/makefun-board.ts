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

function readText(p: string): string {
  return readFileSync(p, 'utf8');
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isFile()) out.push(name);
  }
  return out.sort();
}

export function buildDossier(dir: string, caps: Caps): string {
  const screenshots: Record<string, string> = {};
  const shotsDir = join(dir, 'screenshots');
  try {
    for (const name of listFiles(shotsDir)) {
      const bytes = readFileSync(join(shotsDir, name));
      screenshots[name] = bytes.toString('base64');
    }
  } catch { /* no screenshots dir */ }

  const textParts: string[] = [];
  for (const name of listFiles(join(dir, 'dashboard'))) {
    textParts.push(`--- ${name} ---\n${readText(join(dir, 'dashboard', name))}`);
  }
  let text = textParts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    text = text.slice(0, Math.floor((caps.text_max_bytes / 2))) + '…[truncated]';
  }

  const dossier = {
    screenshots,
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
  };
  return JSON.stringify(dossier);
}
