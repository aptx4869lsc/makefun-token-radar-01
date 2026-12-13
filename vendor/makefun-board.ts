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

function readImage(p: string): { name: string; bytes: number } | null {
  try {
    const bytes = readFileSync(p);
    return { name: p.split(/[\\/]/).pop() ?? p, bytes: bytes.length };
  } catch {
    return null;
  }
}

export function buildDossier(dir: string, caps: { text_max_bytes: number }): unknown {
  const screenshots: { name: string; bytes: number }[] = [];
  const shotsDir = join(dir, 'screenshots');
  try {
    for (const name of readdirSync(shotsDir)) {
      if (name.startsWith('.')) continue;
      const p = join(shotsDir, name);
      if (!statSync(p).isFile()) continue;
      const img = readImage(p);
      if (img) screenshots.push(img);
    }
  } catch {
    // no screenshots directory is fine
  }

  const page = readText(join(dir, 'dashboard', 'index.html'));
  const css = readText(join(dir, 'dashboard', 'app.css'));
  const js = readText(join(dir, 'dashboard', 'app.js'));
  const text = [page, css, js].join('\n').slice(0, caps.text_max_bytes);

  return {
    schema: 'makefun/dossier/v1',
    screenshots,
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
  };
}
