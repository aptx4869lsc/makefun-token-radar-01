// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps?: { max: number; max_bytes: number };
  image_name?: RegExp;
}

function readTextSafe(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  } catch {
    return [];
  }
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  const shotCaps = caps.screenshot_caps ?? { max: 4, max_bytes: 524_288 };
  const nameOk = caps.image_name ?? /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
  const shots: string[] = [];
  const texts: Record<string, string> = {};

  for (const name of listFiles(dir)) {
    const full = join(dir, name);
    try {
      if (statSync(full).isFile()) {
        if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
          if (shots.length < shotCaps.max && nameOk.test(name)) shots.push(name);
        } else if (/\.(html?|css|js|json)$/i.test(name)) {
          texts[name] = readTextSafe(full);
        }
      }
    } catch {
      /* skip unreadable entries */
    }
  }

  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots: shots,
    text_bytes: Object.values(texts).reduce((s, t) => s + Buffer.byteLength(t, 'utf8'), 0),
    text: Object.values(texts).join('\n').slice(0, caps.text_max_bytes),
  };
  return `${JSON.stringify(dossier)}\n`;
}
