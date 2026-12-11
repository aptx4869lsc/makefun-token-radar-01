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

export function buildDossier(ctx: { here: string; out: string; board: unknown[]; radar: unknown; snapshot: unknown }): Dossier {
  const caps: DossierCaps = {
    text_max_bytes: 65_536,
    screenshot_caps: { max: 4, max_bytes: 524_288 },
    image_name: /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/,
  };
  const text = [
    '# Token launch radar',
    '',
    'A pre-token protocol board: implied value if the record stays as it is,',
    'and a farm plan for each row. The board is the entry's own claim.',
    '',
    `Protocols scored: ${ctx.board.length}`,
    '',
    ...(ctx.board as { name: string; implied_value_usd: number; farm_plan: string }[]).slice(0, 12).map(
      (r) => `- ${r.name}: $${r.implied_value_usd.toLocaleString('en-US')} — ${r.farm_plan}`,
    ),
  ].join('\n');
  return {
    schema: 'makefun/dossier/v1',
    screenshots: [],
    text,
    text_bytes: Buffer.byteLength(text, 'utf8'),
    caps,
  };
}
