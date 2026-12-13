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

function readImage(p: string): { bytes: number; sha256: string } | null {
  try {
    const buf = readFileSync(p);
    const crypto = require('node:crypto') as typeof import('node:crypto');
    return { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch {
    return null;
  }
}

export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const screenshots: Array<{ name: string; bytes: number; sha256: string }> = [];
  const dashDir = join(dir, 'dashboard');
  if (statSync(dashDir, { throwIfNoEntry: false })?.isDirectory()) {
    for (const name of readdirSync(dashDir)) {
      if (name.startsWith('.')) continue;
      const img = readImage(join(dashDir, name));
      if (img) screenshots.push({ name, ...img });
    }
  }
  const screenshotsDir = join(dir, 'screenshots');
  if (statSync(screenshotsDir, { throwIfNoEntry: false })?.isDirectory()) {
    for (const name of readdirSync(screenshotsDir)) {
      if (name.startsWith('.')) continue;
      const img = readImage(join(screenshotsDir, name));
      if (img) screenshots.push({ name, ...img });
    }
  }

  const indexHtml = readText(join(dashDir, 'index.html'));
  const appCss = readText(join(dashDir, 'app.css'));
  const appJs = readText(join(dashDir, 'app.js'));
  const pageText = [indexHtml, appCss, appJs].join('\n');
  const truncated = pageText.length > caps.text_max_bytes
    ? pageText.slice(0, caps.text_max_bytes)
    : pageText;

  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    page: {
      bytes: Buffer.byteLength(pageText, 'utf8'),
      sha256: (require('node:crypto') as typeof import('node:crypto')).createHash('sha256').update(pageText).digest('hex'),
      text: truncated,
    },
  };
  return `${JSON.stringify(dossier)}\n`;
}
