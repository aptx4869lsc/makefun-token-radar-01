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
      const r = statSync(full);
      if (r.isDirectory()) { walk(full, rel ? `${rel}/${name}` : name); continue; }
      if (!r.isFile()) continue;
      const relPath = rel ? `${rel}/${name}` : name;
      files.push({ path: relPath, bytes: r.size });
    }
  }
  walk(dir);
  const over = files.filter((f) => f.bytes > caps.text_max_bytes);
  const dossier = {
    dashboard: dir,
    files,
    file_count: files.length,
    total_bytes: files.reduce((a, f) => a + f.bytes, 0),
    over_cap: over.map((f) => f.path),
    ok: over.length === 0,
  };
  return `${JSON.stringify(dossier, null, 2)}\n`;
}
