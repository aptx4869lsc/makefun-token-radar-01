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
import { createHash } from 'node:crypto';

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function buildDossier(dir: string, caps: any = {}): string {
  const textMax = caps.text_max_bytes ?? 65536;
  const shotCaps = caps.screenshots ?? { max: 4, max_bytes: 524288 };
  const dashCaps = caps.dashboard ?? { max_files: 400, max_bytes: 4194304 };
  const files = walk(dir);
  const screenshots: any[] = [];
  const dashboard: any[] = [];
  let text = '';
  for (const path of files) {
    const name = path.slice(dir.length + 1).replace(/\\/g, '/');
    const bytes = readFileSync(path);
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      if (screenshots.length < shotCaps.max && bytes.length <= shotCaps.max_bytes) {
        screenshots.push({ name, bytes: bytes.length, sha256: sha256File(path) });
      }
    } else if (name.startsWith('dashboard/')) {
      if (dashboard.length < dashCaps.max_files && bytes.length <= dashCaps.max_bytes) {
        dashboard.push({ name, bytes: bytes.length, sha256: sha256File(path) });
      }
    } else if (name === 'data.js' || name === 'board.json') {
      const s = bytes.toString('utf8');
      text += s.slice(0, textMax) + '\n';
    }
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    dashboard,
    text_sha256: createHash('sha256').update(text.slice(0, textMax)).digest('hex'),
    text_bytes: Buffer.byteLength(text.slice(0, textMax), 'utf8'),
  };
  return JSON.stringify(dossier);
}
