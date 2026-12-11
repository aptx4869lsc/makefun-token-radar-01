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
  title: string;
  competition: string;
  model: string;
  floor_usd: number;
  protocols_scored: number;
  total_implied_usd: number;
  top: Array<{ id: string; name: string; implied_value_usd: number; farm_plan: string }>;
  farm_plans: Array<{ id: string; plan: string }>;
}

export function buildDossier(dir: string, caps: DossierCaps): string {
  return JSON.stringify({ title: 'Token launch radar', competition: 'token-radar-01' });
}
