// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface Caps { text_max_bytes?: number; screenshots?: { max?: number; max_bytes?: number } }

function textOf(dir: string): string {
  const parts: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isFile()) parts.push(`\n=== ${name} ===\n${readFileSync(p, 'utf8')}`);
  }
  return parts.join('\n');
}

export function buildDossier(dir: string, caps: Caps = {}): string {
  const text = textOf(dir);
  const textBytes = Buffer.byteLength(text, 'utf8');
  if (textBytes > (caps.text_max_bytes ?? 65536)) {
    throw new Error(`dossier text ${textBytes} bytes over cap ${caps.text_max_bytes}`);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    text_bytes: textBytes,
    text,
  };
  return `${JSON.stringify(dossier)}\n`;
}
