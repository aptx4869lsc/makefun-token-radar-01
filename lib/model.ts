// Scoring model for the token launch radar.
//
// Each protocol is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.

export const SWEEP_STEPS = 360;

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    liquidityUsd?: number;
    holders?: number;
    concentration?: number;
    tvlUsd?: number;
    ageDays?: number;
    volume24hUsd?: number;
    riskScore?: number;
  }>;
}

export interface BoardRow {
  name: string;
  score: number;
  signals: Record<string, number>;
  rank: number;
  plan: string;
}

export interface Radar {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number }>;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx]!;
}

function logNorm(v: number, min: number, max: number): number {
  if (v <= 0) return 0;
  const lo = Math.log(Math.max(min, 1));
  const hi = Math.log(Math.max(max, min + 1));
  if (hi <= lo) return 50;
  return clamp(((Math.log(v) - lo) / (hi - lo)) * 100, 0, 100);
}

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot must carry a protocols array');
  }
  return parsed;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const protocols = snapshot.protocols;
  const caps = protocols.map((p) => Number(p.marketCap ?? 0));
  const liqs = protocols.map((p) => Number(p.liquidityUsd ?? 0));
  const holders = protocols.map((p) => Number(p.holders ?? 0));
  const concs = protocols.map((p) => Number(p.concentration ?? 0));
  const tvs = protocols.map((p) => Number(p.tvlUsd ?? 0));
  const ages = protocols.map((p) => Number(p.ageDays ?? 0));
  const vols = protocols.map((p) => Number(p.volume24hUsd ?? 0));
  const risks = protocols.map((p) => Number(p.riskScore ?? 0));

  const capMax = Math.max(1, ...caps);
  const liqMax = Math.max(1, ...liqs);
  const holderMax = Math.max(1, ...holders);
  const tvlMax = Math.max(1, ...tvs);
  const volMax = Math.max(1, ...vols);
  const concMed = percentile(concs, 50);
  const ageMed = percentile(ages, 50);

  const board: BoardRow[] = protocols.map((p) => {
    const cap = logNorm(Number(p.marketCap ?? 0), 1, capMax);
    const liq = logNorm(Number(p.liquidityUsd ?? 0), 1, liqMax);
    const holder = logNorm(Number(p.holders ?? 0), 1, holderMax);
    const conc = clamp((concMed / Math.max(0.01, Number(p.concentration ?? 0))) * 50, 0, 100);
    const tvl = logNorm(Number(p.tvlUsd ?? 0), 1, tvlMax);
    const age = clamp((Number(p.ageDays ?? 0) / Math.max(1, ageMed)) * 50, 0, 100);
    const vol = logNorm(Number(p.volume24hUsd ?? 0), 1, volMax);
    const risk = clamp(100 - (Number(p.riskScore ?? 0) / Math.max(1, Math.max(...risks))) * 100, 0, 100);

    const score = clamp(
      cap * 0.22 + liq * 0.2 + holder * 0.14 + conc * 0.14 + tvl * 0.12 + age * 0.08 + vol * 0.06 + risk * 0.04,
      0,
      100,
    );

    const signals: Record<string, number> = {
      cap: Math.round(cap),
      liq: Math.round(liq),
      holders: Math.round(holder),
      conc: Math.round(conc),
      tvl: Math.round(tvl),
      age: Math.round(age),
      vol: Math.round(vol),
      risk: Math.round(risk),
    };

    const plan = planFor(score, signals);

    return { name: p.name, score: Math.round(score * 10) / 10, signals, rank: 0, plan };
  });

  board.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  board.forEach((row, i) => { row.rank = i + 1; });

  const radar: Radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: board.map((r) => ({ name: r.name, score: r.score })),
  };

  return { board, radar };
}

function planFor(score: number, s: Record<string, number>): string {
  if (score >= 75) return 'Farm now: deep liquidity and broad holders make this the safest pre-token position.';
  if (score >= 55) return 'Watch closely: liquidity is building, add on the next confirmed volume spike.';
  if (score >= 35) return 'Accumulate small: concentration risk is real, size the position for survival.';
  return 'Skip for now: thin books and few holders mean the first move is the only trade.';
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.name || row.score < 0 || row.score > 100) return `bad row: ${row.name}`;
    if (!row.plan) return `missing plan: ${row.name}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}
