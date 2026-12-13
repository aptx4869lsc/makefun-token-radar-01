// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
}

function isImage(name: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const screenshots: string[] = [];
  const textParts: string[] = [];
  const walk = (d: string, depth: number): void => {
    if (depth > 3) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const full = join(d, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;
      if (isImage(name)) {
        if (screenshots.length < (caps.screenshots?.max ?? 4)) {
          screenshots.push(name);
        }
        continue;
      }
      if (name.endsWith('.html') || name.endsWith('.css') || name.endsWith('.js')) {
        try {
          textParts.push(readFileSync(full, 'utf8'));
        } catch {
          // ignore unreadable files
        }
      }
    }
  };
  walk(dir, 0);
  const text = textParts.join('\n');
  const truncated = Buffer.byteLength(text, 'utf8') > caps.text_max_bytes
    ? Buffer.from(text, 'utf8').subarray(0, caps.text_max_bytes).toString('utf8')
    : text;
  return JSON.stringify({
    screenshots,
    text: truncated,
  });
}
