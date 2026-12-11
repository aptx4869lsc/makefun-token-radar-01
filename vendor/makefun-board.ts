// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.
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

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.'));
  } catch {
    return [];
  }
}

function sha256Hex(bytes: string | Buffer): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}

export function buildDossier(dir: string, caps: Caps = {}): string {
  const textMax = caps.text_max_bytes ?? 65536;
  const shots = caps.screenshots ?? { max: 4, max_bytes: 524288 };

  const files = listFiles(dir);
  const screenshots: string[] = [];
  const texts: string[] = [];

  for (const name of files) {
    const full = join(dir, name);
    try {
      if (statSync(full).isDirectory()) continue;
    } catch {
      continue;
    }
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      screenshots.push(name);
    } else if (/\.(html?|css|js|json|md|txt)$/i.test(name)) {
      texts.push(name);
    }
  }

  const page = files.filter((f) => /^index\.html?$/i.test(f)).map(readText).join('\n');
  const style = files.filter((f) => /\.css$/i.test(f)).map(readText).join('\n');
  const script = files.filter((f) => /\.js$/i.test(f)).map(readText).join('\n');
  const text = [page, style, script].join('\n').slice(0, textMax);

  const dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: {
      files: files.sort(),
      screenshots: screenshots.slice(0, shots.max).map((n) => ({
        name: n,
        bytes: statSync(join(dir, n)).size,
        sha256: sha256Hex(readFileSync(join(dir, n))),
      })),
      text: {
        bytes: Buffer.byteLength(text, 'utf8'),
        sha256: sha256Hex(text),
      },
    },
  };

  return JSON.stringify(dossier, null, 2) + '\n';
}
