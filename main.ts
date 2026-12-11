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
  concentration: number;
}

interface Input {
  tokens: Token[];
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readInput(): Input {
  const names = ['tokens.json', 'input.json', 'data.json'];
  for (const name of names) {
    const p = join(IN_DIR, name);
    if (existsSync(p)) {
      const data = readJson(p);
      if (data && Array.isArray(data.tokens)) return data as Input;
    }
  }
  for (const entry of readdirSync(IN_DIR)) {
    if (entry.endsWith('.json')) {
      const data = readJson(join(IN_DIR, entry));
      if (data && Array.isArray(data.tokens)) return data as Input;
    }
  }
  throw new Error('no token list found in input directory');
}

function score(t: Token): number {
  const cap = Math.log10(Math.max(1, t.marketCap));
  const vol = Math.log10(Math.max(1, t.volume24h));
  const liq = Math.log10(Math.max(1, t.liquidity));
  const hold = Math.log10(Math.max(1, t.holders));
  const conc = Math.max(0, 1 - t.concentration);
  const raise = Math.log10(Math.max(1, t.raise));
  return cap * 1.0 + vol * 1.5 + liq * 1.2 + hold * 0.8 + conc * 1.0 + raise * 0.6;
}

function main(): void {
  const input = readInput();
  const ranked = input.tokens
    .map((t) => ({ ...t, score: score(t) }))
    .sort((a, b) => (b.score - a.score) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const report = {
    generated: 'token-launch-radar',
    count: ranked.length,
    tokens: ranked.map((t, i) => ({
      rank: i + 1,
      name: t.name,
      symbol: t.symbol,
      chain: t.chain,
      launchTime: t.launchTime,
      score: Math.round(t.score * 1000) / 1000,
      marketCap: t.marketCap,
      volume24h: t.volume24h,
      liquidity: t.liquidity,
      holders: t.holders,
      concentration: t.concentration,
      raise: t.raise,
    })),
  };

  writeFileSync(join(OUT_DIR, 'radar-report.json'), JSON.stringify(report, null, 2) + '\n');
}

main();
