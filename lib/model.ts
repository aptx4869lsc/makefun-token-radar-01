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

/** One protocol row from the snapshot, before scoring. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

/** The parsed snapshot: the sealed input the whole board is derived from. */
export interface Snapshot {
  protocols: ProtocolRecord[];
}

/** One ranked row on the board the reader sees. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The radar payload written to data.js and rendered by the dashboard. */
export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  generated_from: string;
}

/** Parse the sealed snapshot JSON into the shape the model consumes. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(parsed.protocols) ? parsed.protocols : [];
  return { protocols: protocols.map(normalizeProtocol) };
}

/** Coerce one raw protocol object into a fully-populated record. */
function normalizeProtocol(value: unknown): ProtocolRecord {
  const p = (value ?? {}) as Record<string, unknown>;
  const num = (key: string, fallback: number): number => {
    const v = p[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  return {
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    tvl_usd: num('tvl_usd', 0),
    age_days: num('age_days', 0),
    category: String(p.category ?? 'other'),
    watchlist: Boolean(p.watchlist),
  };
}

/**
 * Score one protocol into an implied value in whole dollars.
 *
 * The value is the entry's own claim about what the protocol's record is worth
 * if it stayed as it is. It blends the record's live TVL with an age curve and a
 * category multiplier, then floors to a positive integer. Pure function of the
 * record: no clock, no randomness, no network.
 */
export function scoreToken(p: ProtocolRecord): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(1, p.age_days);
  const category = CATEGORY_MULTIPLIER[p.category] ?? 1;
  const ageCurve = 1 + Math.log1p(age) / Math.log1p(365);
  const watchlistBoost = p.watchlist ? 1.15 : 1;
  const raw = Math.sqrt(tvl) * ageCurve * category * watchlistBoost;
  const value = Math.floor(raw / 1000);
  return Math.max(1, value);
}

/** Category multipliers: a live-record weight per protocol category. */
const CATEGORY_MULTIPLIER: Record<string, number> = {
  lending: 1.20,
  dex: 1.10,
  bridge: 0.95,
  liquid_staking: 1.05,
  yield: 1.00,
  other: 0.90,
};

/**
 * Build the ranked board and radar payload from a snapshot.
 *
 * Every protocol in the snapshot becomes a row; rows are sorted by implied
 * value descending, then by slug ascending for a stable tie-break, and ranks
 * are assigned 1..N. The radar carries the same rows plus the model label.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      implied_value_usd: scoreToken(p),
      farm_steps: buildFarmSteps(p),
      _slug: p.slug,
    }))
    .sort((a, b) => {
      if (b.implied_value_usd !== a.implied_value_usd) {
        return b.implied_value_usd - a.implied_value_usd;
      }
      return a._slug < b._slug ? -1 : a._slug > b._slug ? 1 : 0;
    });

  const board: BoardRow[] = rows.map((row, i) => ({
    slug: row.slug,
    name: row.name,
    rank: i + 1,
    implied_value_usd: row.implied_value_usd,
    farm_steps: row.farm_steps,
  }));

  const radar: Radar = {
    board: { rows: board },
    model: 'implied-value v1: sqrt(tvl) * age-curve * category, floored to whole dollars',
    generated_from: 'snapshot.json',
  };
  return { board, radar };
}

/**
 * The farm plan for one protocol: what a reader should do before or after a
 * token launch. Three to twelve concrete steps, each 20-600 characters, drawn
 * from the protocol's own record so the plan is specific to it.
 */
export function buildFarmSteps(p: ProtocolRecord): string[] {
  const steps: string[] = [];
  const name = p.name || p.slug;
  const tvl = p.tvl_usd >= 1_000_000 ? '$' + (p.tvl_usd / 1_000_000).toFixed(1) + 'M' : '$' + Math.round(p.tvl_usd).toLocaleString('en-US');
  steps.push(
    'Watch ' + name + ' on the watchlist: ' + tvl + ' TVL and ' + p.age_days + ' days old, so its record is the baseline any token claim must beat.',
  );
  steps.push(
    'Before a token launch, stake or supply liquidity in ' + name + ' to earn the protocol fees now, since a future airdrop usually rewards early users over late ones.',
  );
  steps.push(
    'After a token launch, check whether ' + name + ' distributes the new token to past users; if it does, keep the position open through the snapshot window.',
  );
  if (p.watchlist) {
    steps.push(
      'Because ' + name + ' is on the watchlist, treat its implied value of ' + scoreToken(p) + ' dollars as the entry\'s own claim, not a make.fun forecast of a launch.',
    );
  }
  steps.push(
    'Farm the ' + p.category + ' side of ' + name + ' first: the category multiplier is ' + (CATEGORY_MULTIPLIER[p.category] ?? 1).toFixed(2) + ', so the record carries more weight there.',
  );
  steps.push(
    'Rebalance out of ' + name + ' if its TVL drops below the snapshot baseline, because the implied value is computed from the record staying as it is.',
  );
  return steps;
}

/**
 * Validate the board against the gate's shape. Returns null when the board is
 * valid, or a string naming the first rule it breaks.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return 'row count ' + board.length + ' outside 100..4000';
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return 'rank ' + row.rank + ' at position ' + (i + 1);
    if (!slugs.has(row.slug)) return 'slug ' + row.slug + ' not in snapshot';
    if (seen.has(row.slug)) return 'duplicate slug ' + row.slug;
    seen.add(row.slug);
    if (row.implied_value_usd <= 0) return 'non-positive value at rank ' + row.rank;
    if (row.implied_value_usd >= prev) {
      return 'implied_value_usd ' + row.implied_value_usd + ' at rank ' + row.rank + ' not strictly less than ' + prev;
    }
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return 'farm_steps count at rank ' + row.rank;
    }
    for (const step of row.farm_steps) {
      const len = typeof step === 'string' ? step.length : 0;
      if (len < 20 || len > 600) return 'farm_step length ' + len + ' at rank ' + row.rank;
    }
  }
  for (const p of snapshot.protocols) {
    if (!seen.has(p.slug)) return 'watchlist slug ' + p.slug + ' missing from board';
  }
  return null;
}

/** Serialize the radar payload as a data.js script assigning window.RADAR. */
export function dataScript(radar: Radar): string {
  return 'window.RADAR = ' + JSON.stringify(radar) + ';\n';
}
