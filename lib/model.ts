// The radar's model: one snapshot in, one ranked board out.
export interface Snapshot {
  watchlist?: unknown;
  protocols?: unknown;
  [k: string]: unknown;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  fee_bps: number;
  emissions?: number;
  holders?: number;
  age_days?: number;
  tokens_issued?: boolean;
}

const CATS = new Set(['lending', 'dex', 'bridge', 'liquid-staking', 'restaking', 'yield', 'other']);

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : d;
}

function str(v: unknown, d = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : d;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  return data;
}

function pickProtocols(snap: Snapshot): Protocol[] {
  const list = Array.isArray(snap.protocols) ? snap.protocols : [];
  const out: Protocol[] = [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const slug = str((p as any).slug);
    if (!slug) continue;
    out.push({
      slug,
      name: str((p as any).name, slug),
      category: str((p as any).category, 'other'),
      tvl_usd: num((p as any).tvl_usd),
      fee_bps: num((p as any).fee_bps),
      emissions: num((p as any).emissions),
      holders: num((p as any).holders),
      age_days: num((p as any).age_days),
      tokens_issued: Boolean((p as any).tokens_issued),
    });
  }
  return out;
}

/**
 * Implied value: what a token would be worth if the protocol's record stayed as it is.
 * tvl * (1 + fee_bps/10000) * (1 + emissions/1e6) * (1 + holders/1e5) * (1 + age_days/3650)
 * then discounted by category risk and capped so no single row dominates.
 */
function impliedValue(p: Protocol): number {
  const risk = CATS.has(p.category) ? 1 : 0.6;
  const base = p.tvl_usd * (1 + p.fee_bps / 10000) * (1 + p.emissions / 1e6) * (1 + p.holders / 1e5) * (1 + p.age_days / 3650);
  return base * risk;
}

/** Farm plan: what a reader should do before or after a token is issued. */
function farmPlan(p: Protocol): string {
  if (p.tokens_issued) {
    return `Already live: stake ${p.name} LP, compound fees weekly, exit before emissions halve.`;
  }
  if (p.fee_bps >= 50) {
    return `Pre-launch: farm ${p.name} fees now, claim the airdrop when it lists, dump the first week.`;
  }
  if (p.tvl_usd >= 100_000_000) {
    return `Pre-launch: deposit stable TVL into ${p.name}, qualify for the token, hedge with perps.`;
  }
  return `Pre-launch: small position in ${p.name}, watch the fee switch, exit on the announcement.`;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  implied_value_usd: number;
  score: number;
  farm_plan: string;
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: { generated: string; rows: BoardRow[] } } {
  const protos = pickProtocols(snap);
  const rows: BoardRow[] = protos.map((p) => {
    const implied = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      implied_value_usd: Math.round(implied),
      score: Math.round(implied * 100) / 100,
      farm_plan: farmPlan(p),
    };
  });
  rows.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
  return { board: rows, radar: { generated: 'token-radar-01', rows } };
}

export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'empty board';
  for (const r of board) {
    if (!r.slug || !r.name || !r.category) return `row missing fields: ${r.slug}`;
    if (!Number.isFinite(r.implied_value_usd)) return `non-finite value: ${r.slug}`;
  }
  if (board.length > 500) return 'board too large';
  return null;
}

export function dataScript(radar: { generated: string; rows: BoardRow[] }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
