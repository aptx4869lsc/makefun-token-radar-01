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

function readJson(p: string): any {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function buildDossier(dir: string, caps: { text_max_bytes?: number } = {}): string {
  const files = walk(dir, []);
  const screenshots = files.filter((p) => /\.(png|jpe?g|webp|gif)$/i.test(p));
  const text = files
    .filter((p) => /\.(html?|css|js|json)$/i.test(p))
    .map((p) => `--- ${p} ---\n${readText(p)}`)
    .join('\n');
  const capped = caps.text_max_bytes && Buffer.byteLength(text, 'utf8') > caps.text_max_bytes
    ? text.slice(0, caps.text_max_bytes)
    : text;
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: screenshots.map((p) => ({ path: p, bytes: statSync(p).size })),
    text: capped,
  };
  return `${JSON.stringify(dossier, null, 1)}\n`;
}
