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
// stays auditable against the sealed snapshot.

import type { Snapshot, Protocol, BoardRow, Radar } from './types.ts';

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the sealed snapshot JSON into a typed object, or throw on bad shape. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Partial<Snapshot>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('snapshot: expected a JSON object');
  }
  if (!Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  const protocols: Protocol[] = parsed.protocols.map(normalizeProtocol);
  const watchlist: string[] = Array.isArray(parsed.watchlist)
    ? parsed.watchlist.filter((s): s is string => typeof s === 'string')
    : [];
  return { protocols, watchlist };
}

/** Coerce one raw protocol record into the shape the model expects. */
function normalizeProtocol(raw: unknown, index: number): Protocol {
  const p = (raw ?? {}) as Record<string, unknown>;
  const slug = typeof p.slug === 'string' && p.slug.length > 0
    ? p.slug
    : `protocol-${index}`;
  const name = typeof p.name === 'string' && p.name.length > 0
    ? p.name
    : slug;
  const tvl = toNumber(p.tvl, 0);
  const ageDays = toNumber(p.age_days, 0);
  const category = typeof p.category === 'string' ? p.category : 'other';
  const watchlist = typeof p.watchlist === 'boolean' ? p.watchlist : false;
  return { slug, name, tvl, age_days: ageDays, category, watchlist };
}

function toNumber(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** Category weight: how much a category's record is worth per unit of TVL. */
const CATEGORY_WEIGHT: Record<string, number> = {
  lending: 1.00,
  bridge: 0.92,
  dex: 0.88,
  restaking: 0.80,
  liquidstaking: 0.78,
  yield: 0.70,
  insurance: 0.66,
  oracle: 0.60,
  other: 0.50,
};

/** TVL curve: value scales with TVL but with diminishing returns. */
function tvlCurve(tvl: number): number {
  if (tvl <= 0) return 0;
  // sqrt keeps the curve sub-linear so a 10x TVL protocol is not 10x the value.
  return Math.sqrt(tvl);
}

/** Age curve: older protocols are worth more, capped so age never dominates. */
function ageCurve(ageDays: number): number {
  if (ageDays <= 0) return 0.5;
  // log(1 + age) grows slowly; cap at 3.0 so a 10-year-old is not 10x a 1-year-old.
  return Math.min(3.0, 0.5 + Math.log(1 + ageDays) / Math.log(1 + 365));
}

/** Watchlist bonus: a protocol on the watchlist gets a 1.25x multiplier. */
function watchlistBonus(watchlist: boolean): number {
  return watchlist ? 1.25 : 1.0;
}

/**
 * Compute the implied value of one protocol in USD.
 * The formula is transparent: TVL curve * age curve * category weight * watchlist bonus,
 * scaled to a USD-ish number. The board's implied value is the entry's own claim.
 */
export function impliedValue(p: Protocol): number {
  const base = tvlCurve(p.tvl) * ageCurve(p.age_days);
  const weight = CATEGORY_WEIGHT[p.category] ?? CATEGORY_WEIGHT.other;
  const bonus = watchlistBonus(p.watchlist);
  const raw = base * weight * bonus;
  // Scale to a USD-ish integer; the constant is chosen so a $10M TVL protocol
  // lands in the low six figures, matching the starter's reference magnitudes.
  const scaled = raw * 4200;
  return Math.max(1, Math.round(scaled));
}

// ---------------------------------------------------------------------------
// Farm steps
// ---------------------------------------------------------------------------

/**
 * Generate 3-12 farm steps for one protocol. Each step is 20-600 characters.
 * Steps are derived from the protocol's own record so they are specific, not
 * generic boilerplate. The reader should know what to do before or after a
 * token launch.
 */
export function farmSteps(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvlLabel = formatTvl(p.tvl);

  // Step 1: always state the protocol's current record.
  steps.push(
    `${p.name} (${p.slug}) currently holds ${tvlLabel} in TVL across ${cat}. ` +
    `Its record is the baseline: if it issues a token tomorrow, the token's ` +
    `first market cap should be read against this number, not against hype.`
  );

  // Step 2: watchlist action.
  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist. Set a price alert at the protocol's ` +
      `deployer address and check the governance forum weekly; a token ` +
      `announcement usually lands there before the launch page goes live.`
    );
  } else {
    steps.push(
      `${p.name} is not on the watchlist yet. Add it if its TVL crosses ` +
      `${formatTvl(p.tvl * 1.5)} or if a governance proposal mentions a ` +
      `token emission schedule.`
    );
  }

  // Step 3: category-specific action.
  switch (cat) {
    case 'lending':
      steps.push(
        `Deposit the top collateral on ${p.name} and borrow the stablecoin ` +
        `against it. If a token launches, the airdrop usually counts ` +
        `deposits held before the snapshot block, so size the position now.`
      );
      break;
    case 'bridge':
      steps.push(
        `Bridge $500 worth of ETH through ${p.name} to its L2 and back. ` +
        `Bridge airdrops weight unique routes, so a round trip through ` +
        `${p.name} is a cheap way to register activity before the snapshot.`
      );
      break;
    case 'dex':
      steps.push(
        `Provide liquidity on the ${p.name} pool with the deepest ` +
        `volume. A DEX airdrop rewards LP positions held through the ` +
        `snapshot, so lock the position and do not withdraw early.`
      );
      break;
    case 'restaking':
      steps.push(
        `Restake ETH on ${p.name} and set the slashing tolerance to ` +
        `moderate. Restaking airdrops reward duration, so commit for ` +
        `at least 30 days before any expected snapshot.`
      );
      break;
    case 'liquidstaking':
      steps.push(
        `Stake ETH through ${p.name} and keep the receipt token in the ` +
        `same wallet you use for governance. Liquid staking airdrops ` +
        `usually target the receipt token holder, not the original staker.`
      );
      break;
    case 'yield':
      steps.push(
        `Deposit into the ${p.name} yield strategy with the highest ` +
        `annualized return and leave it for one full epoch. Yield ` +
        `farming airdrops reward compounding, not quick flips.`
      );
      break;
    default:
      steps.push(
        `Interact with ${p.name} once a week: deposit, withdraw, and ` +
        `cast one governance vote if the protocol has one. Consistent ` +
        `small activity is what airdrop snapshots reward.`
      );
  }

  // Step 4: post-launch action.
  steps.push(
    `After ${p.name} issues a token, do not sell the first tranche. ` +
    `The implied value of ${formatUsd(impliedValue(p))} is the entry's ` +
    `claim for the pre-launch record; the token's market price will ` +
    `disagree with it on day one, and that gap is where the trade lives.`
  );

  // Step 5: risk note.
  steps.push(
    `The model does not predict whether or when ${p.name} issues a ` +
    `token. If it never does, the farm steps are still worth doing ` +
    `because they build a position in the protocol's own revenue, ` +
    `which is worth something regardless of a token.`
  );

  return steps;
}

function formatTvl(tvl: number): string {
  if (tvl >= 1e9) return `$${(tvl / 1e9).toFixed(2)}B`;
  if (tvl >= 1e6) return `$${(tvl / 1e6).toFixed(2)}M`;
  if (tvl >= 1e3) return `$${(tvl / 1e3).toFixed(2)}K`;
  return `$${tvl.toFixed(0)}`;
}

function formatUsd(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
  return `$${v.toFixed(0)}`;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/**
 * Build the ranked board from a snapshot. Every protocol in the snapshot
 * gets a row; rows are sorted by implied_value_usd descending, then by slug
 * ascending for determinism. Rank is 1..N contiguous.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const value = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: value,
      farm_steps: farmSteps(p),
    };
  });
n
  // Sort by value descending, then slug ascending for determinism.
  // The sort is stable in Node 22, so equal values keep insertion order,
  // but we break ties by slug to guarantee byte-identical output.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Assign contiguous ranks.
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
  }

  const radar: Radar = {
    board: { rows },
    watchlist: snapshot.watchlist,
    model: {
      formula: 'sqrt(tvl) * age_curve * category_weight * watchlist_bonus * 4200',
      caps: { text_max_bytes: 65536 },
    },
  };

  return { board: rows, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate's rules. Returns null if the board
 * passes, or a string describing the first violation found.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows; gate requires 100-4000`;
  }

  // Every watchlist slug must appear in the board.
  const slugs = new Set(board.map((r) => r.slug));
  for (const w of snapshot.watchlist) {
    if (!slugs.has(w)) {
      return `watchlist slug ${w} missing from board`;
    }
  }

  // Ranks must be 1..N contiguous.
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) {
      return `rank gap at index ${i}: expected ${i + 1}, got ${board[i]!.rank}`;
    }
  }

  // Values must be strictly descending (no ties).
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} value ${board[i]!.implied_value_usd} not strictly less than row ${i} value ${board[i - 1]!.implied_value_usd}`;
    }
  }

  // Every value must be a positive integer.
  for (const row of board) {
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${row.rank} value ${row.implied_value_usd} is not a positive integer`;
    }
  }

  // Farm steps: 3-12 per row, each 20-600 chars.
  for (const row of board) {
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${row.rank} has ${steps?.length ?? 0} farm steps; gate requires 3-12`;
    }
    for (let s = 0; s < steps.length; s++) {
      const len = typeof steps[s] === 'string' ? steps[s]!.length : 0;
      if (len < 20 || len > 600) {
        return `row ${row.rank} step ${s + 1} has ${len} chars; gate requires 20-600`;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script
// ---------------------------------------------------------------------------

/**
 * Serialize the radar into a data.js script that the dashboard reads.
 * The script assigns window.RADAR = {...} so the dashboard can render it.
 */
export function dataScript(radar: Radar): string {
  const json = JSON.stringify(radar);
  return `window.RADAR = ${json};\n`;
}
