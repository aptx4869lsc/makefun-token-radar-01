// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

export function buildDossier(dir: string, caps: { text_max_bytes?: number } = {}): string {
  const textMax = caps.text_max_bytes ?? TEXT_MAX_BYTES;
  const parts: Record<string, unknown> = {};

  const dashDir = join(dir, 'dashboard');
  if (statSync(dashDir, { throwIfNoEntry: false })?.isDirectory()) {
    const text = dossierText(dashDir, textMax);
    parts.dashboard = text;
  }

  const shotDir = join(dir, 'screenshots');
  if (statSync(shotDir, { throwIfNoEntry: false })?.isDirectory()) {
    const shots: Array<{ name: string; bytes: number }> = [];
    for (const name of readdirSync(shotDir)) {
      if (name.startsWith('.')) continue;
      if (!IMAGE_NAME.test(name)) continue;
      const p = join(shotDir, name);
      if (!statSync(p, { throwIfNoEntry: false })?.isFile()) continue;
      shots.push({ name, bytes: statSync(p).size });
    }
    shots.sort((a, b) => a.name.localeCompare(b.name));
    parts.screenshots = shots.slice(0, SCREENSHOT_CAPS.max);
  }

  return JSON.stringify(parts);
}

function dossierText(dir: string, textMax: number): string {
  const chunks: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (!statSync(p, { throwIfNoEntry: false })?.isFile()) continue;
    const bytes = statSync(p).size;
    if (bytes > textMax) continue;
    chunks.push(`=== ${name} (${bytes} bytes) ===\n${readFileSync(p, 'utf8')}`);
  }
  chunks.sort((a, b) => a.localeCompare(b));
  return chunks.join('\n');
}
