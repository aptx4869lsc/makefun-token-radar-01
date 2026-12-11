// The radar's model: one snapshot in, one ranked board out.
// Implied value follows only from the snapshot's own figures.

export interface Snapshot {
  watchlist: string[];
  protocols: Protocol[];
}

export interface Protocol {
  name: string;
  category: string;
  tvl_usd: number;
  fdv_if_token: number;
  emissions?: string;
  notes?: string;
}

export interface BoardRow {
  name: string;
  category: string;
  tvl_usd: number;
  implied_value_usd: number;
  rank: number;
  farm: string;
}

export interface Radar {
  rows: BoardRow[];
  generated_from: string;
}

const WATCHLIST_ONLY = new Set(['watchlist']);

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(data.protocols)) throw new Error('snapshot.protocols must be an array');
  return {
    watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
    protocols: data.protocols.map((p) => ({
      name: String(p.name ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      fdv_if_token: Number(p.fdv_if_token ?? 0),
      emissions: p.emissions ? String(p.emissions) : undefined,
      notes: p.notes ? String(p.notes) : undefined,
    })),
  };
}

function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const fdv = Math.max(0, p.fdv_if_token);
  if (fdv > 0) return fdv;
  if (tvl > 0) return Math.round(tvl * 1.4);
  return 0;
}

function farmPlan(p: Protocol, implied: number): string {
  const tvl = Math.max(0, p.tvl_usd);
  if (tvl === 0) return 'no TVL yet: watch only, nothing to farm';
  if (implied >= 100_000_000) return `before launch: stake ${p.name} LP, claim emissions early, exit on day one`;
  if (implied >= 10_000_000) return `after launch: provide liquidity, compound rewards, exit before emissions decay`;
  return `after launch: small LP position, harvest weekly, exit if TVL drops 20%`;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.name && p.tvl_usd > 0)
    .map((p) => {
      const implied = impliedValue(p);
      return {
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        implied_value_usd: implied,
        rank: 0,
        farm: farmPlan(p, implied),
      };
    })
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return {
    board: rows,
    radar: { rows, generated_from: 'snapshot.json' },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board: no protocol with TVL found';
  if (board.length > snapshot.protocols.length) return 'board longer than snapshot';
  for (const row of board) {
    if (!row.name || row.rank < 1) return `bad row: ${row.name ?? '(unnamed)'}`;
    if (!Number.isFinite(row.implied_value_usd) || row.implied_value_usd < 0) return `bad implied value: ${row.name}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
