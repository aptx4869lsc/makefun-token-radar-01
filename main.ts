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
  raisedUSD: number;
  marketCap: number;
  volume24h: number;
  holders: number;
  liquidityUSD: number;
  topHoldersPct: number;
  socials: { twitter?: string; telegram?: string; website?: string };
  description?: string;
}

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}

function readJsonSafe(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readInput(): Token[] {
  const files = existsSync(IN_DIR) ? readdirSync(IN_DIR).filter(f => f.endsWith('.json')) : [];
  const tokens: Token[] = [];
  for (const f of files) {
    const data = readJsonSafe(join(IN_DIR, f));
    if (!data) continue;
    const arr = Array.isArray(data) ? data : [data];
    for (const item of arr) {
      if (item && typeof item === 'object') tokens.push(item as Token);
    }
  }
  return tokens;
}

function score(t: Token): number {
  const mc = num(t.marketCap);
  const v24 = num(t.volume24h);
  const liq = num(t.liquidityUSD);
  const holders = num(t.holders);
  const top = num(t.topHoldersPct);
  const raised = num(t.raisedUSD);
  const mcScore = mc > 0 ? Math.min(40, Math.log10(mc + 1) * 4) : 0;
  const volScore = v24 > 0 ? Math.min(25, Math.log10(v24 + 1) * 5) : 0;
  const liqScore = liq > 0 ? Math.min(20, Math.log10(liq + 1) * 4) : 0;
  const holderScore = holders > 0 ? Math.min(10, Math.log10(holders + 1) * 2) : 0;
  const topScore = top > 0 ? Math.max(0, 10 - top / 10) : 5;
  const raisedScore = raised > 0 ? Math.min(5, Math.log10(raised + 1)) : 0;
  return Math.round((mcScore + volScore + liqScore + holderScore + topScore + raisedScore) * 100) / 100;
}

function risk(t: Token): string {
  const top = num(t.topHoldersPct);
  const liq = num(t.liquidityUSD);
  const v24 = num(t.volume24h);
  const mc = num(t.marketCap);
  if (top > 80 || (liq > 0 && mc / liq > 50)) return 'high';
  if (top > 60 || (v24 > 0 && mc / v24 > 100)) return 'medium';
  return 'low';
}

function main(): void {
  const tokens = readInput();
  const ranked = tokens
    .map(t => ({ ...t, score: score(t), risk: risk(t) }))
    .sort((a, b) => b.score - a.score);
  const report = {
    generatedAt: 'deterministic',
    total: ranked.length,
    tokens: ranked.map((t, i) => ({
      rank: i + 1,
      name: String(t.name ?? ''),
      symbol: String(t.symbol ?? ''),
      chain: String(t.chain ?? ''),
      score: t.score,
      risk: t.risk,
      launchTime: String(t.launchTime ?? ''),
      raisedUSD: num(t.raisedUSD),
      marketCap: num(t.marketCap),
      volume24h: num(t.volume24h),
      holders: num(t.holders),
      liquidityUSD: num(t.liquidityUSD),
      topHoldersPct: num(t.topHoldersPct),
    })),
  };
  try {
    writeFileSync(join(OUT_DIR, 'radar-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  } catch {
    // /output may not exist in some environments; report still computed
  }
}

main();
