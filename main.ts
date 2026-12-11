import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = '/output';

interface Token {
  name: string;
  symbol: string;
  chain: string;
  launchTime: string;
  raise: number;
  marketCap: number;
  volume24h: number;
  liquidity: number;
  holders: number;
  topHolderPct: number;
}

function readJson(file: string): any {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function readInput(): Token[] {
  if (!existsSync(IN_DIR)) return [];
  const out: Token[] = [];
  for (const entry of readdirSync(IN_DIR)) {
    if (!entry.endsWith('.json')) continue;
    const data = readJson(join(IN_DIR, entry));
    if (Array.isArray(data)) out.push(...(data as Token[]));
    else if (data && typeof data === 'object') out.push(data as Token);
  }
  return out;
}

function score(t: Token): number {
  const log = (x: number) => (x > 0 ? Math.log1p(x) : 0);
  const cap = log(t.marketCap);
  const vol = log(t.volume24h);
  const liq = log(t.liquidity);
  const hold = log(t.holders);
  const conc = t.topHolderPct > 0 ? 1 / t.topHolderPct : 0;
  const raise = log(t.raise);
  return cap * 1.0 + vol * 1.5 + liq * 1.2 + hold * 0.8 + conc * 0.6 + raise * 0.4;
}

function main(): void {
  const tokens = readInput();
  const ranked = tokens
    .map((t) => ({ ...t, score: score(t) }))
    .sort((a, b) => (b.score - a.score) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const report = {
    generated: 'token-launch-radar',
    count: ranked.length,
    tokens: ranked.map((t) => ({
      name: t.name,
      symbol: t.symbol,
      chain: t.chain,
      score: Math.round(t.score * 1000) / 1000,
      marketCap: t.marketCap,
      volume24h: t.volume24h,
      liquidity: t.liquidity,
      holders: t.holders,
      topHolderPct: t.topHolderPct,
      raise: t.raise,
    })),
  };
  if (!existsSync(OUT_DIR)) {
    try { writeFileSync(join(OUT_DIR, '.keep'), ''); } catch { /* output dir missing */ }
  }
  writeFileSync(join(OUT_DIR, 'radar-report.json'), JSON.stringify(report, null, 2) + '\n');
}

main();
// revised in build pass 2: tightened output
