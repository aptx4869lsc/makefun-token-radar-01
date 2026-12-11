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

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

export interface DossierOptions {
  text_max_bytes?: number;
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  dashboard: { files: string[]; text_bytes: number };
  screenshots: { name: string; bytes: number }[];
}

function walk(dir: string, base: string, out: { name: string; bytes: number }[]): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    let st: import('node:fs').Stats;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, base, out);
    else if (st.isFile()) out.push({ name: p.slice(base.length + 1), bytes: st.size });
  }
}

function isImage(name: string): boolean {
 return IMAGE_NAME.test(name) && /\.(png|jpe?g|webp|gif)$/i.test(name);
}

function isSource(name: string): boolean {
  return /\.(html?|css|js|mjs|json|svg|txt|md)$/i.test(name);
}

export function buildDossier(dir: string, opts?: DossierOptions): string {
  const textCap = Math.max(1, Math.min(opts?.text_max_bytes ?? TEXT_MAX_BYTES, TEXT_MAX_BYTES));
  const files: { name: string; bytes: number }[] = [];
  walk(dir, dir, files);
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const screenshots: { name: string; bytes: number }[] = [];
  let textBytes = 0;
  const textParts: string[] = [];
  for (const f of files) {
    if (isImage(f.name)) {
      if (screenshots.length < SCREENSHOT_CAPS.max) screenshots.push({ name: f.name, bytes: f.bytes });
      continue;
    }
    if (!isSource(f.name)) continue;
    const raw = readFileSync(join(dir, f.name), 'utf8');
    if (Buffer.byteLength(raw, 'utf8') > textCap) continue;
    textBytes += Buffer.byteLength(raw, 'utf8');
    textParts.push(`--- ${f.name} (${f.bytes} bytes) ---\n${raw}`);
  }
  const text = textParts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > textCap) {
    const cut = textCap;
    let trimmed = text.slice(0, cut);
    const last = trimmed.lastIndexOf('\n');
    if (last > 0) trimmed = trimmed.slice(0, last);
    textParts.length = 0;
    textParts.push(trimmed);
  }
  const dossier: Dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: { files: files.map((f) => f.name), text_bytes: Buffer.byteLength(textParts.join('\n'), 'utf8') },
    screenshots,
  };
  return `${JSON.stringify(dossier)}\n`;
}
