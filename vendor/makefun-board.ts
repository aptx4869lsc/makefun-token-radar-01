// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readText(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const screenshots: Array<{ name: string; bytes: number }> = [];
  const dashDir = join(dir, 'dashboard');
  try {
    for (const name of readdirSync(dashDir)) {
      const p = join(dashDir, name);
      if (!statSync(p).isFile()) continue;
      screenshots.push({ name, bytes: statSync(p).size });
    }
  } catch {
    // no dashboard dir
  }
  const text = readText(join(dashDir, 'index.html')) + '\n' + readText(join(dashDir, 'app.js'));
  const truncated = Buffer.byteLength(text) > caps.text_max_bytes
    ? Buffer.from(text, 'utf8').subarray(0, caps.text_max_bytes).toString('utf8')
    : text;
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: truncated,
  };
  return JSON.stringify(dossier);
}
