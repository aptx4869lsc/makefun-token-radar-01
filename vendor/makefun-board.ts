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
//                           JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

function readDir(dir: string): string[] {
  const names: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSafe(d)) {
      const full = join(d, name);
      if (statSafe(full).isDirectory()) walk(full);
      else names.push(full);
    }
  };
  walk(dir);
  return names.sort();
}

function readdirSafe(d: string): string[] {
  try { return readdirSync(d); } catch { return []; }
}
function statSafe(p: string): { isDirectory(): boolean } {
  try { return statSync(p); } catch { return { isDirectory: () => false }; }
}

function textOfPage(dir: string, caps: DossierCaps): string {
  const parts: string[] = [];
  for (const name of ['index.html', 'app.js', 'app.css']) {
    const p = join(dir, name);
    if (statSafe(p).isFile()) {
      parts.push(`--- ${name} ---\n${readFileSync(p, 'utf8')}`);
    }
  }
  const data = join(dir, '..', 'data.js');
  if (statSafe(data).isFile()) {
    parts.push(`--- data.js ---\n${readFileSync(data, 'utf8')}`);
  }
  let text = parts.join('\n');
  if (Buffer.byteLength(text, 'utf8') > caps.text_max_bytes) {
    text = text.slice(0, Math.floor(caps.text_max_bytes / 3));
  }
  return text;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const shots: string[] = [];
  const shotCaps = caps.screenshot_caps ?? { max: 4, max_bytes: 524_288 };
  for (const p of readDir(join(dir, 'screenshots'))) {
    const name = p.split(/[\\/]/).pop()!;
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) continue;
    const bytes = statSafe(p).size;
    if (shots.length >= shotCaps.max || bytes > shotCaps.max_bytes) continue;
    shots.push(name);
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    dashboard: readDir(dir).filter((p) => p.startsWith(join(dir, 'dashboard')) || statSafe(p).isFile()).length,
    screenshots: shots,
    text: textOfPage(dir, caps),
  };
  return `${JSON.stringify(dossier)}\n`;
}
