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
  tokens: number;
  staking_apr: number;
}

export interface Snapshot {
  floor_usd: number;
  protocols: Protocol[];
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  momentum: number;
  tvl_usd: number;
  fee_30d_usd: number;
  emissions: number;
  farm_plan: string;
}

export interface Radar {
  title: string;
  model: string;
  footer: string;
  rows: BoardRow[];
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protos = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    floor_usd: num(data.floor_usd, 50_000_000),
    protocols: protos.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      category: String(p.category ?? 'other'),
      tvl_usd: num(p.tvl_usd),
      mcap_usd: num(p.mcap_usd),
      ch_24h: num(p.ch_24h),
      fee_30d_usd: num(p.fee_30d_usd),
      emissions: num(p.emissions),
      age_days: num(p.age_days),
      tokens: num(p.tokens),
      staking_apr: num(p.staking_apr)
    }))
  };
}

// Implied value: what a token would be worth if the protocol's record stayed as it is.
// Value from fees (annualized), plus a TVL premium, minus dilution from emissions.
export function impliedValue(p: Protocol, floor: number): number {
  const annualFees = p.fee_30d_usd * 12;
  const feeMultiple = clamp(annualFees / floor, 0, 8);
  const feeValue = annualFees * (0.35 + 0.65 * feeMultiple);
  const tvlPremium = p.tvl_usd * 0.012;
  const dilution = p.emissions > 0 ? p.emissions * 0.18 : 0;
  return Math.max(0, feeValue + tvlPremium - dilution);
}

// Momentum: 24h change blended with fee trend and age discount.
export function momentum(p: Protocol): number {
  const ageFactor = clamp(1 - p.age_days / 365, 0.25, 1);
  const feeTrend = p.fee_30d_usd > 0 ? 8 : 0;
  return clamp((p.ch_24h * 0.6 + feeTrend + (p.staking_apr > 0 ? 2 : 0)) * ageFactor, -100, 100);
}

export function farmPlan(p: Protocol): string {
  if (p.emissions > 0 && p.staking_apr > 0) {
    return 'Stake before the emissions window opens; harvest fees after.';
  }
  if (p.emissions > 0) {
    return 'Wait for emissions, then farm fees; do not chase the first airdrop.';
  }
  if (p.fee_30d_usd > 0 && p.staking_apr > 0) {
    return 'Stake now for fee yield; add exposure after the token claim.';
  }
  if (p.fee_30d_usd > 0) {
    return 'Farm fees on the side; hold until the token claim is live.';
  }
  return 'Watch only: no fee or emissions engine to farm yet.';
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols
    .filter((p) => p.slug)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      implied_value_usd: impliedValue(p, snapshot.floor_usd),
      momentum: momentum(p),
      tvl_usd: p.tvl_usd,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_plan: farmPlan(p)
    }));

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  const radar: Radar = {
    title: 'Pre-token protocols ranked by implied value',
    model:
      'Implied value = annualized fees x (0.35 + 0.65 x fee/floor, capped 8) + 1.2% of TVL - 18% of emissions. ' +
      'Momentum = (0.6 x 24h change + fee trend + staking bonus) x age factor.',
    footer: 'A board is the entry\'s own claim about what a token would be worth; make.fun makes no such claim.',
    rows
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'empty board';
  if (board.length !== snapshot.protocols.length) return 'row count mismatch';
  for (const row of board) {
    if (!row.slug || !Number.isFinite(row.implied_value_usd)) return 'bad row: ' + row.slug;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return 'not sorted';
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return 'window.RADAR = ' + JSON.stringify(radar) + ';\n';
}
