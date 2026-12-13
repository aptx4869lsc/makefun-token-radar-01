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

const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const TEXT_MAX_BYTES = 65_536;

export interface DossierCaps {
  text_max_bytes?: number;
  max?: number;
  max_bytes?: number;
}

export function buildDossier(dir: string, caps: DossierCaps = {}): string {
  const textMax = caps.text_max_bytes ?? TEXT_MAX_BYTES;
  const maxImgs = caps.max ?? 4;
  const maxBytes = caps.max_bytes ?? 524_288;
  const screenshots: Array<{ name: string; bytes: number }> = [];
  const dashDir = join(dir, 'dashboard');
  let pageText = '';
  try {
    for (const name of readdirSync(dashDir)) {
      if (name.startsWith('.')) continue;
      const p = join(dashDir, name);
      const st = statSync(p);
      if (!st.isFile()) continue;
      if (name.endsWith('.html') || name.endsWith('.css') || name.endsWith('.js')) {
        pageText += `\n### ${name}\n${readFileSync(p, 'utf8')}`;
      }
    }
  } catch { /* no dashboard */ }
  pageText = pageText.slice(0, textMax);
  try {
    for (const name of readdirSync(dir)) {
      if (!IMAGE_NAME.test(name)) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (!st.isFile()) continue;
      if (screenshots.length >= maxImgs) break;
      if (st.size > maxBytes) continue;
      screenshots.push({ name, bytes: st.size });
    }
  } catch { /* no screenshots */ }
  return `${JSON.stringify({
    schema: 'makefun/dossier/v1',
    screenshots,
    text: pageText,
    text_bytes: Buffer.byteLength(pageText, 'utf8'),
  })}\n`;
}
