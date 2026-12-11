// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install.

export interface DossierCaps {
  text_max_bytes: number;
  screenshot_caps: { max: number; max_bytes: number };
}

export interface DossierInput {
  screenshots: string[];
  text: string;
}

export interface Dossier {
  screenshots: string[];
  text: string;
  text_bytes: number;
  screenshot_count: number;
  screenshot_cap: number;
}

export function buildDossier(input: DossierInput, caps: DossierCaps): Dossier {
  const text = input.text.slice(0, caps.text_max_bytes);
  const shots = input.screenshots.slice(0, caps.screenshot_caps.max);
  return {
    screenshots: shots,
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
    screenshot_count: shots.length,
    screenshot_cap: caps.screenshot_caps.max,
  };
}
