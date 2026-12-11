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

export function buildDossier(args: {
  here: string;
  out: string;
  board: unknown[];
  radar: unknown;
  snapshot: unknown;
  textMaxBytes: number;
  screenshotCaps: { max: number; max_bytes: number };
  imageName: RegExp;
}): Dossier {
  const { here, out, board, radar, snapshot, textMaxBytes, screenshotCaps, imageName } = args;
  const screenshots: string[] = [];
  const textParts: string[] = [];

  const read = (p: string): string => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return '';
    }
  };

  const dashDir = `${here}/dashboard`;
  const dashFiles = ['index.html', 'app.css', 'app.js'];
  for (const f of dashFiles) {
    const c = read(`${dashDir}/${f}`);
    if (c) {
      textParts.push(`--- dashboard/${f} ---\n${c}`);
      screenshots.push(`dashboard/${f}`);
    }
  }

  const top = read(`${out}/board.json`);
  if (top) textParts.push(`--- board.json ---\n${top}`);

  const text = textParts.join('\n');
  const textBytes = Buffer.byteLength(text, 'utf8');

  return {
    schema: 'makefun/dossier/v1',
    screenshots,
    text,
    text_bytes: textBytes,
    caps: { text_max_bytes: textMaxBytes, screenshot_caps: screenshotCaps, image_name: imageName.source },
  };
}

import { readFileSync } from 'node:fs';
