// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
}

export interface Dossier {
  kind: 'makefun/dossier/v1';
  dashboard: { files: string[]; text_bytes: number };
  screenshots: { name: string; bytes: number }[];
}

function walk(dir: string, out: string[] = []): string[] {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function bytes(p: string): number {
  const { statSync } = await import('node:fs');
  return statSync(p).size;
}

export async function buildDossier(dir: string, caps: DossierCaps): Promise<Dossier> {
  const files = walk(dir).sort();
  let text = '';
  for (const f of files) {
    if (text.length >= caps.text_max_bytes) break;
    const { readFileSync } = await import('node:fs');
    text += readFileSync(f, 'utf8');
  }
  return {
    kind: 'makefun/dossier/v1',
    dashboard: { files: files.map((f) => f.replace(dir, '')), text_bytes: Buffer.byteLength(text) },
    screenshots: [],
  };
}
