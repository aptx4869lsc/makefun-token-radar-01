// make.fun dossier builder (vendored): canonical dossier JSON of a dashboard directory.
export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
  image_name: RegExp;
}

export interface Dossier {
  schema: 'makefun/dossier/v1';
  screenshots: string[];
  text: string;
  text_bytes: number;
  caps: DossierCaps;
}

function walk(dir: string, out: string[]): string[] {
  try {
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs');
    for (const name of readdirSync(dir)) {
      const full = `${dir}/${name}`;
      if (statSync(full).isDirectory()) walk(full, out);
      else out.push(full);
    }
  } catch { /* ignore */ }
  return out;
}

export function buildDossier(caps: DossierCaps): Dossier {
  const here = require('node:path').dirname(require('node:url').fileURLToPath(require('node:url').pathToFileURL(__filename).href));
  const files = walk(`${here}/../dashboard`, []);
  const text = files.map((f) => `--- ${f} ---\n${require('node:fs').readFileSync(f, 'utf8')}`).join('\n');
  const screenshots: string[] = [];
  try {
    const sdir = `${here}/../screenshots`;
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs');
    for (const name of readdirSync(sdir)) {
      if (name.startsWith('.')) continue;
      const full = `${sdir}/${name}`;
      if (statSync(full).isFile() && caps.image_name.test(name)) screenshots.push(name);
    }
  } catch { /* no screenshots */ }
  return {
    schema: 'makefun/dossier/v1',
    screenshots,
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
    caps,
  };
}
