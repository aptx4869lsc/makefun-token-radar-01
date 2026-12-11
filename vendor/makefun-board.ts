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
      if (statSync(full).isDirectory()) walk(full, r);
      else files.push({ path: r, bytes: statSync(full).size });
    }
  }
  walk(dir);
  const dossier = {
    dashboard: files,
    file_count: files.length,
    total_bytes: files.reduce((s, f) => s + f.bytes, 0),
    text_cap_bytes: caps.text_max_bytes,
    over_cap: files.filter((f) => f.bytes > caps.text_max_bytes).length,
  };
  return `${JSON.stringify(dossier, null, 2)}\n`;
}
