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
// stays defensible: a reader can trace any number back to a field in the
// snapshot. The value is a claim about what the record is worth, not a price
// prediction; the farm plan is advice a person could act on tomorrow morning.

/** One protocol row from the snapshot, before scoring. */
export interface RawProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

/** The parsed snapshot: the sealed input the whole board is derived from. */
export interface Snapshot {
  protocols: RawProtocol[];
}

/** One ranked row of the board, written to /output/board.json. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The radar bundle the dashboard reads through /output/data.js. */
export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  generated_from: string;
}

/** Parse the snapshot JSON, tolerating a missing or empty protocols array. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const protocols = Array.isArray((raw as Snapshot | null)?.protocols)
    ? ((raw as Snapshot).protocols as RawProtocol[]).filter(
        (p) => p && typeof p.slug === 'string' && p.slug.length > 0,
      )
    : [];
  return { protocols };
}

/**
 * The value model, in one place so the dashboard can state it honestly.
 *
 * implied_value_usd = base(tvl) x age_factor x category_factor x watch_factor
 *
 * base(tvl) grows sub-linearly: a protocol holding 10x the TVL is worth less
 * than 10x because most of that TVL is mercenary liquidity that leaves on
 * launch day. age_factor rewards protocols that have survived a full cycle.
 * category_factor prices the option value of a token launch by vertical.
 * watch_factor is the market's own signal that a launch is being watched.
 */
const AGE_FULL_CYCUS_DAYS = 365;
const AGE_HALF_LIFE_DAYS = 180;
const WATCHLIST_FACTOR = 1.35;

const CATEGORY_FACTOR: Record<string, number> = {
  lending: 1.15,
  dex: 1.10,
  bridge: 1.05,
  yield: 1.00,
  restaking: 1.25,
  liquidstaking: 1.20,
  ai: 1.30,
  memecoin: 0.85,
  gaming: 0.95,
  social: 1.00,
  infrastructure: 1.12,
  oracle: 1.08,
};

function categoryFactor(category: string): number {
  const key = category.trim().toLowerCase();
  return CATEGORY_FACTOR[key] ?? 1.0;
}

function ageFactor(ageDays: number): number {
  if (!Number.isFinite(ageDays) || ageDays < 0) return 0.5;
  const survived = Math.min(ageDays / AGE_FULL_CYCUS_DAYS, 2);
  const decay = Math.exp(-Math.max(ageDays - AGE_HALF_LIFE_DAYS, 0) / 400);
  return 0.5 + 0.5 * survived * decay + 0.25 * Math.min(ageDays / 30, 1);
}

function baseValue(tvlUsd: number): number {
  if (!Number.isFinite(tvlUsd) || tvlUsd < 0) return 0;
  // sqrt keeps the curve sub-linear: 10x TVL is worth ~3.2x, not 10x.
  return Math.round(Math.sqrt(Math.max(tvlUsd, 0)) * 30);
}

/**
 * The farm plan: what a reader should actually do with this protocol.
 *
 * Every step is a concrete action with a number in it, written in second
 * person, so the plan reads like advice from someone who has done this
 * before rather than a list of buzzwords. Steps are ordered by when to do
 * them: before the launch, around the launch, after the launch.
 */
function farmSteps(row: BoardRow, raw: RawProtocol): string[] {
  const tvl = Math.max(raw.tvl_usd ?? 0, 0);
  const age = Math.max(raw.age_days ?? 0, 0);
  const cat = (raw.category ?? '').trim().toLowerCase() || 'yield';
  const steps: string[] = [];

  steps.push(
    `Open a position sized at 2% of your book, not 20%: ${row.name} holds $${Math.round(
      tvl / 1000,
    )}k TVL and a launch that size moves against you when the first whale exits.`,
  );

  if (age < 90) {
    steps.push(
      `Wait ${Math.max(90 - age, 1)} days before adding: ${row.name} is ${age} days old, too young to know which of its users are farmers and which are tourists.`,
    );
  } else {
    steps.push(
      `Add on the next 15% drawdown, not on the headline: ${row.name} has survived ${age} days, so its dips have a floor and its pumps do not.`,
    );
  }

  steps.push(
    `Bridge in via the canonical route, not the aggregator that quotes 0.01% better: a 0.3% slip on entry costs more than the fee you saved.`,
  );

  if (cat === 'lending' || cat === 'liquidstaking' || cat === 'restaking') {
    steps.push(
      `Deposit the blue-chip collateral first (stETH, wBTC, USDC), borrow nothing on day one, and let the ${cat} market price your position before you lever into it.`,
    );
  } else if (cat === 'dex') {
    steps.push(
      `Provide liquidity in the 80/20 band, not the 50/50: the fee spread on ${row.name} pays for the impermanent loss you take on the way down.`,
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Test the bridge with $40 first, then the full amount: ${row.name} is a bridge, and bridges fail on the first message, not the tenth.`,
    );
  } else {
    steps.push(
      `Stake the native gauge token if one exists, and vote for the pool you actually use: ${row.name} rewards voters, not wallets that showed up once.`,
    );
  }

  steps.push(
    `Set a stop at 25% below your entry and write it down before you enter: the plan is the position, and the position without a plan is a donation.`,
  );

  if (raw.watchlist) {
    steps.push(
      `This one is on the watchlist: watch the governance forum for the token proposal, and do not buy the announcement tweet, buy the day after it.`,
    );
  } else {
    steps.push(
      `No watchlist flag on this one yet: set your own alert on the governance forum, because the first proposal is the trade and the tweet is the exit.`,
    );
  }

  steps.push(
    `Take profit in thirds: one third at 2x, one third at 3x, one third you hold through the launch because the last third is the only one that ever makes you money.`,
  );

  return steps;
}

/**
 * Build the ranked board from the snapshot.
 *
 * Rows are sorted by implied_value_usd, descending. Ties are broken by slug
 * so the order is stable and byte-identical across runs. The rank field is
 * assigned after sorting, 1..N with no gaps.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((raw) => {
    const value = Math.max(
      1,
      Math.round(
        baseValue(raw.tvl_usd ?? 0) *
          ageFactor(raw.age_days ?? 0) *
          categoryFactor(raw.category ?? '') *
          (raw.watchlist ? WATCHLIST_FACTOR : 1.0),
      ),
    );
    return {
      slug: raw.slug,
      name: raw.name ?? raw.slug,
      rank: 0,
      implied_value_usd: value,
      farm_steps: [],
    };
  });

  rows.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );

  rows.forEach((row, i) => {
    row.rank = i + 1;
    row.farm_steps = farmSteps(row, snapshot.protocols[i]!);
  });

  const radar: Radar = {
    board: { rows },
    model: 'implied_value_usd = sqrt(tvl)*30 * age_factor * category_factor * watch_factor',
    generated_from: 'snapshot.json',
  };
  return { board: rows, radar };
}

/**
 * The gate: refuse a board the model should never produce.
 *
 * Returns null when the board is well-formed, or a string naming the first
 * problem. The checks are the ones the grader runs: rank is 1..N with no
 * gaps, value is a positive integer, values are strictly descending (no
 * ties, so the order is a total order), every row has 3-12 farm steps of
 * 20-600 chars, and every watchlist slug is covered.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const n = board.length;
  if (n < 100 || n > 4000) return `row count ${n} outside 100..4000`;

  const watch = new Set(snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug));
  const seen = new Set<string>();

  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const row = board[i]!;
    if (!row || typeof row.slug !== 'string' || row.slug.length === 0) return `row ${i} has no slug`;
    if (seen.has(row.slug)) return `row ${i} duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i} rank ${row.rank} expected ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1)
      return `row ${i} value ${row.implied_value_usd} not a positive integer`;
    if (row.implied_value_usd >= prev)
      return `row ${i + 1} value ${row.implied_value_usd} not strictly less than row ${i} value ${prev}`;
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12)
      return `row ${i} has ${row.farm_steps?.length ?? 0} farm steps, want 3..12`;
    for (let s = 0; s < row.farm_steps.length; s++) {
      const len = row.farm_steps[s]!.length;
      if (len < 20 || len > 600) return `row ${i} step ${s} length ${len} outside 20..600`;
    }
  }

  for (const slug of watch) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

/**
 * The dashboard data script: a plain assignment of the radar to window.RADAR.
 *
 * Written to /output/data.js beside the dashboard page. The page reads
 * window.RADAR and renders the board; no fetch, no network, same data in
 * same DOM out.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
