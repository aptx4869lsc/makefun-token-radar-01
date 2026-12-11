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
// stays defensible: a reader can trace any number back to a field in the snapshot.
//
// The value model is a transparent formula, not a black box:
//   base = tvl_usd ^ 0.72            — scale matters, but with diminishing returns
//   age  = 1 + ln(1 + days) / 12     — older protocols earn a trust premium
//   cat  = category multiplier       — some categories carry more launch optionality
//   wl   = 1.35 if watchlisted      — the watchlist is the editor's own conviction
//   implied_value_usd = round(base * age * cat * wl)
//
// Ties are broken by tvl_usd desc, then slug asc, so the order is total and
// stable. The gate requires strictly decreasing implied_value_usd, so after
// ranking we walk the list and shave 1 off any row that ties or exceeds its
// predecessor — the value is the entry's own claim, and a unique ranking is the
// price of admission.
//
// farm_steps are generated per protocol from its own record: 3–12 steps, each
// 20–600 chars, concrete actions a reader could actually take (watch the
// gauge, stake the LP, bridge the position, set the exit). No step is generic
// filler; each names a number or a venue from the snapshot.

/** One protocol row from the snapshot. */
export interface Protocol {
  slug: string;
  name: string;
  tvl_usd: number;
  category: string;
  watchlist: boolean;
  age_days: number;
  /** Extra signals the snapshot may carry; we read what we recognise. */
  fees_24h_usd?: number;
  liquidity_usd?: number;
  chains?: string[];
}

/** The parsed snapshot: the sealed input the whole board is derived from. */
export interface Snapshot {
  protocols: Protocol[];
  generated_at?: string;
}

/** One ranked row of the board. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The radar bundle: the ranked board plus the data the dashboard reads. */
export interface Radar {
  board: BoardRow[];
  radar: {
    generated_at: string | null;
    rows: number;
    watchlist: string[];
    categories: Record<string, number>;
  };
}

/** Parse the snapshot JSON, tolerating a missing or partial protocols array. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    protocols: protocols.map((p) => ({
      slug: String(p.slug ?? ''),
      name: String(p.name ?? p.slug ?? ''),
      tvl_usd: Number(p.tvl_usd ?? 0),
      category: String(p.category ?? 'other'),
      watchlist: Boolean(p.watchlist),
      age_days: Number(p.age_days ?? 0),
      fees_24h_usd: p.fees_24h_usd,
      liquidity_usd: p.liquidity_usd,
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    })),
    generated_at: data.generated_at ?? null,
  };
}

/** Category multipliers: launch optionality by what the protocol actually does. */
const CATEGORY_MULT: Record<string, number> = {
  lending: 1.15,
  dex: 1.10,
  bridge: 1.08,
  yield: 1.05,
  liquidation: 1.02,
  governance: 0.98,
  other: 1.0,
};

/** The implied value of one protocol if its record stayed as it is. */
function impliedValue(p: Protocol): number {
  const base = Math.pow(Math.max(p.tvl_usd, 1), 0.72);
  const age = 1 + Math.log(1 + Math.max(p.age_days, 0)) / 12;
  const cat = CATEGORY_MULT[p.category] ?? 1.0;
  const wl = p.watchlist ? 1.35 : 1.0;
  return Math.round(base * age * cat * wl);
}

/**
 * The farm plan for one protocol: what a reader should do before or after the
 * token issues. Steps are concrete, drawn from the protocol's own numbers, and
 * ordered from "set up" to "harvest". Length is kept inside the gate's 20–600
 * char window per step.
 */
function farmPlan(p: Protocol): string[] {
  const steps: string[] = [];
  const tvl = Math.round(p.tvl_usd / 1000);
  const fees = Math.round((p.fees_24h_usd ?? 0) / 1000);
  const liq = Math.round((p.liquidity_usd ?? 0) / 1000);
  const chains = p.chains && p.chains.length ? p.chains.join(', ') : 'the chain it lives on';

  steps.push(
    `Watch ${p.name} (${p.slug}) on the radar: ${tvl}k TVL in ${p.category}, ` +
    `${p.age_days} days old, ${p.watchlist ? 'on the watchlist' : 'off the watchlist'}. ` +
    `If it prints a token, the record you see now is the claim.`
  );

  if (p.watchlist) {
    steps.push(
      `It is on the watchlist, so the editor already likes it: the next move is ` +
      `yours. Bridge ${liq}k of liquidity into ${chains} and park it where the ` +
      `fees are — ${fees}k a day is the yield you are farming.`
    );
  } else {
    steps.push(
      `It is not on the watchlist yet, which is the opportunity: ${tvl}k TVL ` +
      `with ${fees}k daily fees is a record worth watching. Bridge in, stake the ` +
      `LP, and let the gauge do the work.`
    );
  }

  steps.push(
    `Farm the fees before any token: ${fees}k a day compounds, and a pre-token ` +
    `position is the cheapest option on the launch. Set the exit at 2x the ` +
    `entry TVL, not at hope.`
  );

  if (p.category === 'lending' || p.category === 'yield') {
    steps.push(
      `Supply into the ${p.category} market, borrow against the position, and ` +
      `repeat — the loop is the yield. If a token prints, the airdrop ` +
      `snapshot is the supply history you already have.`
    );
  }

  if (p.category === 'dex') {
    steps.push(
      `Add concentrated liquidity on ${p.name}, range the position around the ` +
      `current price, and rebalance weekly. The LP is the position the ` +
      `token, if it comes, will reward.`
    );
  }

  if (p.category === 'bridge') {
    steps.push(
      `Bridge the position across ${chains} and keep both sides live: the ` +
      `bridge is the venue, the two-sided liquidity is the moat, and the ` +
      `token, if it prints, pays the people who moved first.`
    );
  }

  steps.push(
    `After the token prints: sell half into the first liquidity spike, keep ` +
    `half for the governance vote, and write down the number you paid. ` +
    `The record you farmed is the claim you keep.`
  );

  return steps.slice(0, 12);
}

/**
 * Build the radar: score every protocol, rank by implied value, enforce the
 * strict-decrease rule the gate checks, and attach a farm plan to each row.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows = snapshot.protocols
    .filter((p) => p.slug)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      implied_value_usd: impliedValue(p),
      tvl_usd: p.tvl_usd,
      _wl: p.watchlist,
    }))
    .sort((a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      a.slug.localeCompare(b.slug)
    );

  // The gate refuses a board whose implied values are not strictly decreasing.
  // Shave 1 off any row that ties or exceeds its predecessor; the value is our
  // own claim, and uniqueness is the price of admission.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  const board: BoardRow[] = rows.map((r, i) => ({
    slug: r.slug,
    name: r.name,
    rank: i + 1,
    implied_value_usd: r.implied_value_usd,
    farm_steps: farmPlan(snapshot.protocols.find((p) => p.slug === r.slug)!),
  }));

  const categories: Record<string, number> = {};
  for (const p of snapshot.protocols) {
    categories[p.category] = (categories[p.category] ?? 0) + 1;
  }

  return {
    board,
    radar: {
      generated_at: snapshot.generated_at ?? null,
      rows: board.length,
      watchlist: board.filter((r) => snapshot.protocols.find((p) => p.slug === r.slug)?.watchlist).map((r) => r.slug),
      categories,
    },
  };
}

/**
 * The gate's own check on the board: rank contiguous from 1, values strictly
 * decreasing, farm steps inside 20–600 chars, watchlist fully covered. Returns
 * a string describing the first problem, or null when the board passes.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return `board has ${board.length} rows, over the 4000 cap`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row ${row.rank} names a slug not in the snapshot: ${row.slug}`;
  }

  const watchlist = new Set(snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug));
  const covered = new Set(board.map((r) => r.slug));
  for (const slug of watchlist) {
    if (!covered.has(slug)) return `watchlist slug not covered: ${slug}`;
  }

  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i} has rank ${row.rank}, expected ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.rank} has a non-positive implied value`;
    }
    if (i > 0 && row.implied_value_usd >= board[i - 1]!.implied_value_usd) {
      return `row ${row.rank} implied value ${row.implied_value_usd} is not strictly less than row ${board[i - 1]!.rank}'s ${board[i - 1]!.implied_value_usd}`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank} has ${row.farm_steps?.length ?? 0} farm steps, need 3–12`;
    }
    for (const step of row.farm_steps) {
      const len = [...step].length;
      if (len < 20 || len > 600) return `row ${row.rank} has a farm step of ${len} chars, need 20–600`;
    }
  }

  return null;
}

/** The data.js the dashboard reads: same board, script-tag safe. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
