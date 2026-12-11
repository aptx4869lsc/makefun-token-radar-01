// Scoring model for token-radar-01: implied value of a pre-token protocol.
export interface Protocol {
  id: string;
  name: string;
  category: string;
  tvl: number;
  fees: number;
  tvlChangePct: number;
  ageDays: number;
  liquidityScore: number;
  riskScore: number;
  emissions: number;
}

export interface Snapshot {
  protocols: Protocol[];
}

export interface BoardRow {
  id: string;
  name: string;
  category: string;
  impliedValue: number;
  momentum: number;
  risk: number;
  farmPlan: string;
}

export interface Radar {
  rows: BoardRow[];
  model: string;
  generatedAt: string;
}

const MODEL = 'implied-value-v1';

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data.protocols || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return data;
}

function clamp01(n: number): number {
  if (!isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function score(p: Protocol): { implied: number; momentum: number; risk: number } {
  const base = Math.log10(Math.max(p.tvl, 1)) * 10;
  const feeYield = p.tvl > 0 ? (p.fees / p.tvl) * 100 : 0;
  const momentum = clamp01(p.tvlChangePct / 100) * 30 + clamp01(p.fees / Math.max(p.tvl, 1)) * 20;
  const ageFactor = clamp01(p.ageDays / 365) * 10;
  const risk = clamp01(p.riskScore) * 50 + clamp01(1 - p.liquidityScore) * 20;
  const implied = base + feeYield * 2 + momentum + ageFactor - risk + (p.emissions > 0 ? 5 : 0);
  return { implied: Math.round(implied * 100) / 100, momentum: Math.round(momentum * 100) / 100, risk: Math.round(risk * 100) / 100 };
}

function farmPlan(p: Protocol, s: { implied: number; momentum: number; risk: number }): string {
  if (s.risk > 40) return 'Wait: risk score ' + Math.round(s.risk) + ' exceeds the 40 threshold; do not farm yet.';
  if (s.momentum > 25 && p.tvlChangePct > 0) return 'Farm now: TVL up ' + Math.round(p.tvlChangePct) + '% with fee yield ' + (p.tvl > 0 ? ((p.fees / p.tvl) * 100).toFixed(2) : '0') + '%.';
  if (p.emissions > 0) return 'Watch: emissions ' + p.emissions + ' but momentum ' + Math.round(s.momentum) + ' is flat.';
  return 'Skip: no emissions and momentum ' + Math.round(s.momentum) + '.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const s = score(p);
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      impliedValue: s.implied,
      momentum: s.momentum,
      risk: s.risk,
      farmPlan: farmPlan(p, s),
    };
  });
  rows.sort((a, b) => (b.impliedValue - a.impliedValue) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { board: rows, radar: { rows, model: MODEL, generatedAt: '2026-12-11T00:00:00.000Z' } };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.id || !row.name || !row.farmPlan) return 'incomplete row: ' + row.id;
    if (!isFinite(row.impliedValue) || row.impliedValue < 0) return 'bad implied value: ' + row.id;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return 'window.RADAR = ' + JSON.stringify(radar) + ';\n';
}
