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
  top10Holders: number;
}

function readJson(file: string): any {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function loadTokens(): Token[] {
  const tokens: Token[] = [];
  if (!existsSync(IN_DIR)) return tokens;
  for (const entry of readdirSync(IN_DIR)) {
    if (!entry.endsWith('.json')) continue;
    const data = readJson(join(IN_DIR, entry));
    if (Array.isArray(data)) {
      tokens.push(...(data as Token[]));
    } else if (data && typeof data === 'object') {
      tokens.push(data as Token);
    }
  }
  return tokens;
}

function clamp01(x: number): number {
  if (!isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function scoreToken(t: Token): number {
  const capScore = clamp01(Math.log10(Math.max(t.marketCap, 1)) / 12);
  const volScore = clamp01(Math.log10(Math.max(t.volume24h, 1)) / 8);
  const liqScore = clamp01(Math.log10(Math.max(t.liquidity, 1)) / 6);
  const holderScore = clamp01(Math.log10(Math.max(t.holders, 1)) / 6);
  const conc = t.holders > 0 ? clamp01(t.top10Holders / t.holders) : 1;
  const concScore = 1 - conc;
  const raiseScore = clamp01(Math.log10(Math.max(t.raise, 1)) / 8);
  const raw =
    0.25 * capScore +
    0.25 * volScore +
    0.2 * liqScore +
    0.15 * holderScore +
    0.1 * concScore +
    0.05 * raiseScore;
  return Math.round(raw * 10000) / 10000;
}

function rank(tokens: Token[]): Token[] {
  return tokens
    .map((t) => ({ ...t, score: scoreToken(t) }))
    .sort((a, b) =>
      b.score - a.score ||
      b.marketCap - a.marketCap ||
      b.volume24h - a.volume24h ||
      a.name.localeCompare(b.name)
    );
}

function main(): void {
  const tokens = rank(loadTokens());
  const report = {
    generatedBy: 'token-launch-radar',
    count: tokens.length,
    tokens: tokens.map((t) => ({
      name: t.name,
      symbol: t.symbol,
      chain: t.chain,
      score: t.score,
      marketCap: t.marketCap,
      volume24h: t.volume24h,
      liquidity: t.liquidity,
      holders: t.holders,
      top10Concentration:
        t.holders > 0
          ? Math.round((t.top10Holders / t.holders) * 10000) / 10000
          : 0,
    })),
  };
  writeFileSync(join(OUT_DIR, 'radar-report.json'), JSON.stringify(report, null, 2) + '\n');
}

main();
