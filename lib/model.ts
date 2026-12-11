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
// is reproducible from the sealed snapshot alone.

/** One protocol record from the sealed snapshot. */
export interface Protocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

/** The parsed snapshot: the sealed input the whole board is derived from. */
export interface Snapshot {
  protocols: Protocol[];
}

/** One ranked row of the board. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The radar payload written to data.js and read by the dashboard. */
export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  generated_from: string;
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  return {
    protocols: data.protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      tvl_usd: Number(p.tvl_usd ?? 0),
      age_days: Number(p.age_days ?? 0),
      category: String(p.category ?? 'other'),
      watchlist: Boolean(p.watchlist),
    })),
  };
}

/**
 * The value model: a pure function of the protocol's own record.
 *
 * implied_value_usd is the entry's own claim of what the protocol's record is
 * worth if it stayed as it is. It is a monotone function of tvl_usd and
 * age_days so the board is reproducible and strictly ordered by construction.
 *
 *   base      = tvl_usd scaled by category weight
 *   age bonus = log2(1 + age_days) * age coefficient
 *   watchlist = flat multiplier when the snapshot flags it
 *
 * The result is floored to a positive integer and nudged down by rank later so
 * the board is strictly decreasing (the gate refuses ties).
 */
const CATEGORY_WEIGHT: Record<string, number> = {
  lending: 0.12,
  dex: 0.10,
  bridge: 0.08,
  restaking: 0.14,
  liquidstaking: 0.11,
  yield: 0.09,
  stablecoin: 0.13,
  other: 0.07,
};

function categoryWeight(category: string): number {
  return CATEGORY_WEIGHT[category] ?? CATEGORY_WEIGHT.other ?? 0.07;
}

function impliedValue(p: Protocol): number {
  const base = p.tvl_usd * categoryWeight(p.category);
  const ageBonus = Math.log2(1 + Math.max(p.age_days, 0)) * 1200;
  const watch = p.watchlist ? 1.25 : 1.0;
  const value = (base + ageBonus) * watch;
  return Math.max(1, Math.floor(value));
}

/**
 * Build the ranked board from a snapshot.
 *
 * Every protocol in the snapshot gets a row. Rows are sorted by implied value
 * descending; rank is assigned 1..N in that order. The value is nudged down by
 * one per rank step so the board is strictly decreasing even when two protocols
 * score identically — the gate refuses ties.
 */
export function buildRadar(snapshot: Snapshot): { board: { rows: BoardRow[] }; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmPlan(p),
  }));

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));

  let prev = Infinity;
  rows.forEach((row, i) => {
    row.rank = i + 1;
    if (row.implied_value_usd >= prev) {
      row.implied_value_usd = Math.max(1, prev - 1);
    }
    prev = row.implied_value_usd;
  });

  const radar: Radar = {
    board: { rows },
    model: 'implied-value v1: tvl * category weight + log2(age) bonus, watchlist x1.25',
    generated_from: 'sealed snapshot',
  };
  return { board: radar.board, radar };
}

/**
 * The farm plan: what a reader should do to farm the protocol before or after
 * it issues a token. Three to twelve concrete steps, each 20-600 chars, derived
 * from the protocol's own record so the plan is reproducible and specific.
 */
function farmPlan(p: Protocol): string[] {
  const steps: string[] = [];
  const cat = p.category || 'other';

  steps.push(
    `Watch ${p.name} (${p.slug}) on-chain: track TVL at ${p.tvl_usd.toLocaleString()} USD and ` +
      `age ${p.age_days} days in the ${cat} category, and note every weekly change in the ` +
      `protocol's own dashboard before any token announcement.`
  );

  steps.push(
    `Qualify for the ${cat} airdrop now: deposit or stake the assets the protocol's docs name, ` +
      `keep the position open through the snapshot window, and screenshot the position hash so ` +
      `the activity is provable if the protocol issues a token later.`
  );

  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist: that flag is the strongest signal in the snapshot, so ` +
        `prioritize it — set a calendar reminder for the protocol's governance calls and any ` +
        `token-holder snapshot the team announces.`
    );
  }

  steps.push(
    `Read the ${cat} category's fee switch: if ${p.name} routes fees to a treasury or a ve-token ` +
      `model, model the cash flow at current TVL and write down the break-even TVL where the ` +
      `token's implied value clears your entry cost.`
  );

  steps.push(
    `Stress-test the ${cat} position: if TVL drops 30% in a week, does ${p.name} still clear ` +
      `its debt ratio or liquidity threshold? If not, size the position so a drawdown that ` +
      `size does not force a liquidation before the token window opens.`
  );

  if (p.age_days > 180) {
    steps.push(
      `${p.name} is ${p.age_days} days old — mature enough that a token launch is a ` +
        `governance question, not a product question. Read the latest two governance ` +
        `proposals and note which ones touch token issuance or fee distribution.`
    );
  }

  steps.push(
    `Track the ${cat} competitors: list the three nearest protocols by TVL, compare their ` +
      `fee switches and token models, and decide which one you would farm if you could only ` +
      `hold one — that comparison is the entry's own claim, not make.fun's.`
  );

  steps.push(
    `Set the exit rule before you enter: write down the TVL or the token price at which you ` +
      `sell, and the date by which you must have sold if nothing happens — a plan without ` +
      `an exit is a bet, and this board is a radar, not a bet.`
  );

  return steps;
}

/**
 * The gate check: returns null when the board is valid, or a string naming the
 * first rule it breaks. The grader runs this before writing board.json.
 */
export function boardIssue(board: { rows: BoardRow[] }, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} out of 1..4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of rows) {
    if (!slugs.has(row.slug)) return `row ${row.rank}: slug ${row.slug} not in snapshot`;
    if (!row.name) return `row ${row.rank}: missing name`;
    if (!Number.isInteger(row.rank) || row.rank < 1) return `row ${row.rank}: bad rank`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.rank}: implied_value_usd must be a positive integer`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank}: farm_steps must have 3..12 entries`;
    }
    for (const step of row.farm_steps) {
      const len = [...step].length;
      if (len < 20 || len > 600) return `row ${row.rank}: farm step ${len} chars out of 20..600`;
    }
  }

  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      return `row ${rows[i].rank}: value not strictly less than row ${rows[i - 1].rank}`;
    }
  }

  const watchlist = snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug);
  for (const slug of watchlist) {
    if (!rows.some((r) => r.slug === slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

/** Serialize the radar payload as a data.js script the dashboard reads. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
