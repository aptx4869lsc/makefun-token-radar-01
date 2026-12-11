// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as
//                            canonical JSON bytes: the page's source text plus its file list.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes?: number }

function textOf(dir: string): string {
  const parts: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p).isFile()) continue;
    parts.push(`--- ${name} ---\n${readFileSync(p, 'utf8')}`);
  }
  return parts.join('\n');
}

export function buildDossier(dir: string, caps: Caps = {}): string {
  const text = textOf(dir).slice(0, caps.text_max_bytes ?? 65_536);
  const dossier = {
    schema: 'makefun/dossier/v1',
    page: text,
    files: readdirSync(dir).filter((n) => !n.startsWith('.')).sort(),
  };
  return `${JSON.stringify(dossier)}\n`;
}
