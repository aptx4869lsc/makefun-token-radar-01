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

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function loadTokens(): Token[] {
  if (!existsSync(IN_DIR)) return [];
  const out: Token[] = [];
  for (const entry of readdirSync(IN_DIR)) {
    if (!entry.endsWith('.json')) continue;
    const p = join(IN_DIR, entry);
    let data: unknown;
    try {
      data = readJson(p);
    } catch {
      continue;
    }
    const rec = isRecord(data) ? data : isRecord((data as any)?.token) ? (data as any).token : null;
    if (!rec) continue;
    out.push({
      name: str(rec.name ?? rec.symbol, 'unknown'),
      symbol: str(rec.symbol ?? rec.name, '').toUpperCase(),
      chain: str(rec.chain, 'unknown'),
      launchTime: str(rec.launchTime ?? rec.launchedAt, ''),      raise: num(rec.raise ?? rec.raised),
      marketCap: num(rec.marketCap ?? rec.market_cap),
      volume24h: num(rec.volume24h ?? rec.volume_24h),
      liquidity: num(rec.liquidity ?? rec.liquidityUsd),
      holders: num(rec.holders ?? rec.holderCount),
      topHolderPct: num(rec.topHolderPct ?? rec.top_holder_pct),
    });
  }
  return out;
}

function score(t: Token): number {
  const log = (x: number) => (x > 0 ? Math.log10(x) : -6);
  const cap = log(t.marketCap);
  const vol = log(t.volume24h);
  const liq = log(t.liquidity);
  const hld = log(t.holders);
  const conc = Math.max(0, 100 - t.topHolderPct);
  const raise = log(t.raise);
  return (
    cap * 0.30 +
    vol * 0.25 +
    liq * 0.20 +
    hld * 0.15 +
    conc * 0.05 +
    raise * 0.05
  );
}

function main(): void {
  const tokens = loadTokens();
  const ranked = tokens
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
      topHolderPct: t.topHolderPct,
      raise: t.raise,
    })),
  };

  if (!existsSync(OUT_DIR)) {
    try {
      writeFileSync(OUT_DIR + '.radar-mkdir-test', '');
    } catch {
      process.exit(0);
    }
  }
  writeFileSync(join(OUT_DIR, 'radar-report.json'), JSON.stringify(report, null, 2) + '\n');
}

main();
