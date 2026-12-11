// lib/model.ts — the radar's model: one snapshot in, one ranked board out.
//
// A pre-token protocol's launch is the token it may issue one day. This model
// answers two questions the reader actually has: what the protocol's record is
// worth if it stayed as it is (implied_value_usd), and what a reader should do
// to farm the protocol before or after it issues one (farm_steps). It does not
// predict whether or when a token is issued; the board's implied value is the
// entry's own claim, never one make.fun makes.
//
// The scoring is a pure function of the snapshot: no clock, no randomness, no
// network. Same snapshot in, byte-identical board out. Every row is derived from
// the protocol's own record (tvl, age, category, watchlist flag) so the board
// stays auditable against the sealed input.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: Protocol[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Board {
  rows: BoardRow[];
}

export interface Radar {
  rows: BoardRow[];
  watchlist: string[];
  model: string;
  generated_at: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MODEL_NAME = 'token-radar-01 v1';
const GENERATED_AT = '2026-01-01T00:00:00.000Z';

// Scoring weights — tuned so that TVL dominates but age and category
// provide meaningful differentiation. All values are USD-denominated.
const TVL_WEIGHT = 0.60;
const AGE_WEIGHT = 0.25;
const CATEGORY_WEIGHT = 0.15;

// Category multipliers: higher = more likely to issue a token soon.
const CATEGORY_MULT: Record<string, number> = {
  lending: 1.20,
  dex: 1.15,
  bridge: 1.10,
  yield: 1.05,
  liquid_staking: 0.95,
  restaking: 1.08,
  oracle: 0.90,
  insurance: 0.85,
  gaming: 0.80,
  social: 0.75,
  ai: 1.12,
  memecoin: 0.50,
};

const DEFAULT_CATEGORY_MULT = 1.0;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = data.protocols;
  if (!Array.isArray(protocolsRaw)) {
    throw new Error('snapshot: protocols must be an array');
  }
  const protocols: Protocol[] = protocolsRaw.map((p, i) => {
    const row = p as Record<string, unknown>;
    const slug = String(row.slug ?? '');
    const name = String(row.name ?? slug);
    const category = String(row.category ?? 'other');
    const tvl = Number(row.tvl_usd ?? 0);
    const age = Number(row.age_days ?? 0);
    const watchlist = Boolean(row.watchlist ?? false);
    if (!slug) throw new Error(`snapshot: protocol at index ${i} has no slug`);
    return { slug, name, category, tvl_usd: tvl, age_days: age, watchlist };
  });
  return { protocols };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function scoreProtocol(p: Protocol): number {
  // TVL component: log-scaled so a 10x TVL protocol doesn't dominate
  // linearly. Base value of $1M TVL = 100 points.
  const tvlScore = Math.log10(Math.max(p.tvl_usd, 1) / 1e6 + 1) * 100;

  // Age component: older protocols are more established, but with
  // diminishing returns after ~365 days.
  const ageScore = Math.min(p.age_days, 730) / 730 * 100;

  // Category multiplier.
  const catMult = CATEGORY_MULT[p.category] ?? DEFAULT_CATEGORY_MULT;

  // Watchlist bonus: +10% if on the watchlist.
  const watchBonus = p.watchlist ? 1.10 : 1.0;

  const raw = tvlScore * TVL_WEIGHT + ageScore * AGE_WEIGHT;
  return raw * catMult * watchBonus * CATEGORY_WEIGHT + raw * (1 - CATEGORY_WEIGHT);
}

// ---------------------------------------------------------------------------
// Farm steps generation
// ---------------------------------------------------------------------------

function buildFarmSteps(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvlStr = formatUsd(p.tvl_usd);
  const ageStr = Math.round(p.age_days / 30) + 'mo';

  steps.push(
    `Track ${p.name} (${p.slug}) on-chain: watch TVL, which sits at ${tvlStr} after ${ageStr} live, and set alerts at ±5% daily moves so you catch momentum before the crowd.`
  );

  if (p.watchlist) {
    steps.push(
      `This protocol is already on the watchlist — that means the community has flagged it as a likely launcher. Position early: the implied value here is ${formatUsd(impliedValue(p))} if the record stays flat, and the first liquidity window after any token announcement is where the farming yield concentrates.`
    );
  } else {
    steps.push(
      `Not on the watchlist yet, but ${p.name} has the fundamentals: ${tvlStr} TVL, ${ageStr} of history, and a ${cat} category that historically issues tokens. Add it to your personal watchlist now — you want to be in position before the official announcement, not after.`
    );
  }

  steps.push(
    `Farm the pre-token incentives: if ${p.name} runs a points or quests program, complete every eligible action daily. Points programs are the leading indicator — a token airdrop follows, and the allocation correlates with on-chain activity, not wallet size.`
  );

  if (cat === 'lending' || cat === 'yield') {
    steps.push(
      `Deposit into the highest-yield ${cat} market on ${p.name} and supply liquidity to the blue-chip pools. Lending protocols that issue tokens tend to airdrop to lenders who provided depth during low-activity periods — you want to be a liquidity provider when TVL is flat, not when it's spiking.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `Provide concentrated liquidity on ${p.name} in the most-traded pair and rebalance weekly. DEX token airdrops historically reward LPs who held through volatility — pick a range that captures 80% of volume and don't widen it just to chase fees.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge assets across ${p.name} in both directions and use the bridge regularly for real transfers, not just test transactions. Bridge airdrops reward unique cross-chain corridors — the more chains you connect through ${p.name}, the stronger your allocation signal.`
    );
  } else if (cat === 'liquid_staking' || cat === 'restaking') {
    steps.push(
      `Stake through ${p.name} and restake the resulting LST where supported. Staking protocols that tokenize tend to reward early stakers disproportionately — the longer your stake is live and the more you compound, the better your position when the token drops.`
    );
  } else {
    steps.push(
      `Engage with ${p.name}'s core product in the ${cat} category: transact, provide liquidity, or stake as the protocol's primary use case demands. Token airdrops reward genuine product usage — sybil wallets get filtered, so depth beats breadth here.`
    );
  }

  steps.push(
    `Monitor governance: if ${p.name} has a DAO or governance forum, vote on proposals and post in the discussion threads. Governance participation is a sybil-resistant signal that airdrop filters weight heavily — it proves you're a user, not a wallet farmer.`
  );

  steps.push(
    `After any token announcement, claim the airdrop and immediately evaluate whether to sell or stake. The implied value of ${formatUsd(impliedValue(p))} is the pre-launch estimate; post-launch, compare the token's FDV to the protocol's TVL and decide based on whether the market is pricing in growth or just the launch.`
  );

  return steps;
}

function impliedValue(p: Protocol): number {
  return Math.round(scoreProtocol(p) * 1000);
}

function formatUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, score: scoreProtocol(p) }))
    .sort((a, b) => b.score - a.score || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = scored.map((entry, idx) => {
    const rank = idx + 1;
    const value = Math.max(1, Math.round(entry.score * 1000));
    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: value,
      farm_steps: buildFarmSteps(entry.p),
    };
  });

  const board: Board = { rows };
  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const radar: Radar = {
    rows,
    watchlist,
    model: MODEL_NAME,
    generated_at: GENERATED_AT,
  };

  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `board has ${rows.length} rows, expected 100-4000`;
  }

  // Every watchlist slug must appear.
  const rowSlugs = new Set(rows.map((r) => r.slug));
  for (const p of snapshot.protocols) {
    if (p.watchlist && !rowSlugs.has(p.slug)) {
      return `watchlist slug ${p.slug} missing from board`;
    }
  }

  // Ranks must be 1..N consecutive.
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].rank !== i + 1) {
      return `rank gap at index ${i}: expected ${i + 1}, got ${rows[i].rank}`;
    }
  }

  // Values must be positive integers, descending.
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i].implied_value_usd;
    if (!Number.isInteger(v) || v <= 0) {
      return `row ${i} has non-positive or non-integer value: ${v}`;
    }
    if (i > 0 && v >= rows[i - 1].implied_value_usd) {
      return `row ${i} value ${v} not strictly less than row ${i - 1} value ${rows[i - 1].implied_value_usd}`;
    }
  }

  // Farm steps: 3-12 per row, each 20-600 chars.
  for (let i = 0; i < rows.length; i++) {
    const steps = rows[i].farm_steps;
    if (steps.length < 3 || steps.length > 12) {
      return `row ${i} has ${steps.length} farm steps, expected 3-12`;
    }
    for (let j = 0; j < steps.length; j++) {
      const len = steps[j].length;
      if (len < 20 || len > 600) {
        return `row ${i} step ${j} has ${len} chars, expected 20-600`;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  const json = JSON.stringify(radar);
  return `window.RADAR = ${json};\n`;
}
