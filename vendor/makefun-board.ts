// make.fun dashboard-dossier library (vendored, Node 22 stdlib only, erasable TypeScript).
// buildDossier(dir, caps) returns canonical JSON bytes describing the dashboard directory.
export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const files: string[] = [];
  function walk(d: string, rel = ''): void {
    let entries: string[] = [];
    try { entries = fs.readdirSync(d); } catch { return; }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const full = path.join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      let st: fs.Stats;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) walk(full, r);
      else if (st.isFile()) files.push(r);
    }
  }
  walk(dir);
  files.sort();
  const textParts: string[] = [];
  const screenshots: string[] = [];
  for (const rel of files) {
    const full = path.join(dir, rel);
    const buf = fs.readFileSync(full);
    const isImage = /^\.(png|jpe?g|webp|gif)$/i.test(rel);
    if (isImage) {
      if (screenshots.length < (caps.screenshot_max ?? 4)) screenshots.push(rel);
      continue;
    }
    if (buf.length > caps.text_max_bytes) continue;
    textParts.push(rel + '\n' + buf.toString('utf8'));
  }
  const dossier = {
    schema: 'makefun/dossier/v1',
    screenshots,
    text: textParts.join('\n---\n').slice(0, caps.text_max_bytes),
  };
  return JSON.stringify(dossier);
}
