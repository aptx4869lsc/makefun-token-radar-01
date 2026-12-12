// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// buildDossier(dir, caps) returns canonical JSON bytes describing the dashboard directory:
// the screenshots plus a text of the page's source, sized to the text cap.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string, out: string[]): string[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

function textOf(p: string): string {
  const buf = readFileSync(p);
  if (buf.length > 65536) return buf.slice(0, 65536).toString('utf8');
  return buf.toString('utf8');
}

export function buildDossier(dir: string, caps: { text_max_bytes?: number } = {}): string {
  const cap = caps.text_max_bytes ?? 65536;
  const files = walk(dir, []).sort();
  const entries = files.map((p) => {
    let bytes = 0;
    try { bytes = statSync(p).size; } catch { bytes = 0; }
    return { path: p.slice(dir.length).replace(/^[/\\]/, ''), bytes, text: textOf(p).slice(0, cap) };
  });
  return JSON.stringify({ dashboard: entries }, null, 2);
}
