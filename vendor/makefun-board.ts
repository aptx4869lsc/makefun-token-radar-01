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
  schema: 'makefun/dossier/v1';
  text: string;
  screenshots: { name: string; bytes: number }[];
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.'));
  } catch {
    return [];
  }
}

function statOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

export function buildDossier(dir: string, caps: DossierCaps): Dossier {
  const parts: string[] = [];
  const screenshots: { name: string; bytes: number }[] = [];

  const indexHtml = readText(`${dir}/index.html`);
  if (indexHtml) parts.push(`--- index.html ---\n${indexHtml}`);

  const appCss = readText(`${dir}/app.css`);
  if (appCss) parts.push(`--- app.css ---\n${appCss}`);

  const appJs = readText(`${dir}/app.js`);
  if (appJs) parts.push(`--- app.js ---\n${appJs}`);

  const dataJs = readText(`${dir}/data.js`);
  if (dataJs) parts.push(`--- data.js ---\n${dataJs.slice(0, caps.text_max_bytes)}`);

  const dashDir = `${dir}/dashboard`;
  for (const name of listFiles(dashDir)) {
    const src = `${dashDir}/${name}`;
    const bytes = statOf(src);
    if (bytes > 0) screenshots.push({ name, bytes });
  }

  const shotDir = `${dir}/screenshots`;
  for (const name of listFiles(shotDir)) {
    const src = `${shotDir}/${name}`;
    const bytes = statOf(src);
    if (bytes > 0 && (!caps.screenshot_caps || screenshots.length < caps.screenshot_caps.max)) {
      screenshots.push({ name, bytes });
    }
  }

  const text = parts.join('\n\n').slice(0, caps.text_max_bytes);
  return { schema: 'makefun/dossier/v1', text, screenshots };
}

import { readFileSync, readdirSync, statSync } from 'node:fs';
