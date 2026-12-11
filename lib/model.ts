// The scoring model: implied value, momentum, and a farm plan per protocol.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  ch_24h: number;
  fee_30d_usd: number;
  emissions: number;
  age_days: number;
}

export interface Snapshot {
  protocols: Protocol[];
  floor_usd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  momentum: number;
  farm_plan: string;
}

export interface Radar {
  board: BoardRow[];
  snapshot: Snapshot;
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protos = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    protocols: protos.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: Number(p.tvl_usd ?? 0),
      mcap_usd: Number(p.mcap_usd ?? 0),
      ch_24h: Number(p.ch_24h ?? 0),
      fee_30d_usd: Number(p.fee_30d_usd ?? 0),
      emissions: Number(p.emissions ?? 0),
      age_days: Number(p.age_days ?? 0),
    })),
    floor_usd: Number(data.floor_usd ?? 50_000_000),
  };
}

/**
 * Implied value: if the protocol issued a token today, what would it be worth?
 * We use a fee-backed valuation: annualized fees / target yield, floored at the
 * protocol's TVL as a sanity bound. Momentum blends 24h change and fee growth.
 */
export function impliedValue(p: Protocol, floor: number): number {
  const annualizedFees = p.fee_30d_usd * 12;
  const yieldTarget = 0.08; // 8% target yield for a fee-backed token
  const feeBacked = annualizedFees / yieldTarget;
  const tvlBacked = p.tvl_usd * 0.4; // 40% of TVL as token value proxy
  const raw = Math.max(feeBacked, tvlBacked);
  return Math.max(floor, Math.round(raw));
}

export function momentum(p: Protocol): number {
  const feeMomentum = p.fee_30d_usd > 0 ? Math.min(100, p.fee_30d_usd / 100_000) : 0;
  const changeComponent = Math.abs(p.ch_24h) > 50 ? 50 : Math.abs(p.ch_24h);
  const ageDiscount = Math.max(0, 1 - p.age_days / 365);
  return Math.round((feeMomentum + changeComponent) * ageDiscount);
}

/** A concrete farm plan: what a reader should do before or after a token launch. */
export function farmPlan(p: Protocol, value: number): string {
  const annualized = p.fee_30d_usd * 12;
  if (annualized > 10_000_000) {
    return `Lock liquidity now; at ${Math.round(value / 1e6)}M implied value, early stakers capture the fee share before emissions dilute.`;
  }
  if (p.emissions > 0 && p.tvl_usd > 50_000_000) {
    return `Wait for the emission schedule; farm the LP pool at ${p.slug} and stake before the token price anchors to fees.`;
  }
  if (p.tvl_usd > 100_000_000) {
    return `Watch the governance vote; a token launch here would reprice ${p.name} to ${Math.round(value / 1e6)}M — position before the snapshot.`;
  }
  return `Skip ${p.slug}: fees of ${Math.round(annualized).toLocaleString()}/yr don't back a token above the floor.`;
}

/** Build the ranked radar board from the snapshot. */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const value = impliedValue(p, snapshot.floor_usd);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: value,
      momentum: momentum(p),
      farm_plan: farmPlan(p, value),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  return { board: rows, snapshot };
}

/** The gate: refuse a board that breaks the contract. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'empty board';
  for (const row of board) {
    if (!row.slug || !row.name) return `row missing slug or name: ${JSON.stringify(row)}`;
    if (typeof row.implied_value_usd !== 'number' || row.implied_value_usd < 0) return `bad implied value for ${row.slug}`;
    if (typeof row.momentum !== 'number' || row.momentum < 0 || row.momentum > 200) return `bad momentum for ${row.slug}`;
    if (typeof row.farm_plan !== 'string' || row.farm_plan.length < 10) return `bad farm plan for ${row.slug}`;
  }
  const seen = new Set<string>();
  for (const row of board) {
    if (seen.has(row.slug)) return `duplicate slug: ${row.slug}`;
    seen.add(row.slug);
  }
  return null;
}

/** Write the dashboard data script from the radar. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ board: radar.board, generated: 'deterministic' })};\n`;
}
