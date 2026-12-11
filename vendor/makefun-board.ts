// make.fun dashboard-dossier library (vendored, Node 22 stdlib only, erasable TypeScript).
// buildDossier(dir, caps) returns canonical JSON bytes describing the dashboard directory.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function buildDossier(dir: string, caps: { text_max_bytes: number }): string {
  const files: { path: string; bytes: number }[] = [];
  function walk(d: string, rel = ''): void {
    let entries: string[] = [];
    try { entries = readdirSync(d); } catch { return; }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const full = join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      try {
        if (statSync(full).isDirectory()) { walk(full, r); continue; }
      } catch { continue; }
      try { files.push({ path: r, bytes: statSync(full).size }); } catch { /* skip */ }
    }
  }
  walk(dir);
  const dossier = {
    dashboard: files,
    caps,
    total_bytes: files.reduce((a, f) => a + f.bytes, 0),
  };
  return `${JSON.stringify(dossier)}\n`;
}
