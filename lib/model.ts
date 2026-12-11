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
// stays auditable against the snapshot the grader sealed.

/** One protocol as it appears in the sealed snapshot. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
}

/** One ranked row of the board. */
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
  board: Board;
  watchlist: string[];
  categories: string[];
}

/** Parse the sealed snapshot JSON into the shape the model consumes. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return { protocols: protocols.map(normalizeProtocol) };
}

function normalizeProtocol(p: Partial<SnapshotProtocol>): SnapshotProtocol {
  const slug = String(p.slug ?? '');
  return {
    slug,
    name: String(p.name ?? slug),
    tvl_usd: Number.isFinite(p.tvl_usd) ? (p.tvl_usd as number) : 0,
    age_days: Number.isFinite(p.age_days) ? (p.age_days as number) : 0,
    category: String(p.category ?? 'other'),
    watchlist: p.watchlist === true,
  };
}

/**
 * Build the ranked board and the radar summary the dashboard reads.
 *
 * implied_value_usd is the entry's own claim of what the protocol's record is
 * worth if it issued a token today and the record stayed as it is. The formula
 * is deliberately simple and auditable: a base share of live TVL, an age
 * multiplier that rewards protocols with a record long enough to trust, and a
 * category multiplier that prices the sectors a reader actually farms in.
 */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const rows = snapshot.protocols
    .filter((p) => p.slug.length > 0)
    .map((p) => ({
      protocol: p,
      value: scoreValue(p),
    }))
    .sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value;
      return a.protocol.slug.localeCompare(b.protocol.slug);
    });

  const boardRows: BoardRow[] = rows.map((entry, index) => ({
    slug: entry.protocol.slug,
    name: entry.protocol.name,
    rank: index + 1,
    implied_value_usd: entry.value,
    farm_steps: buildFarmSteps(entry.protocol, index + 1),
  }));

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug)
    .sort((a, b) => a.localeCompare(b));

  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => p.category)),
  ).sort((a, b) => a.localeCompare(b));

  return {
    board: { rows: boardRows },
    radar: { board: { rows: boardRows }, watchlist, categories },
  };
}

/** The entry's own value claim for one protocol's record. */
function scoreValue(p: SnapshotProtocol): number {
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(1, p.age_days);
  const ageMultiplier = 1 + Math.min(1.5, Math.log10(age + 1) * 0.6);
  const categoryMultiplier = categoryWeight(p.category);
  const raw = Math.sqrt(tvl) * ageMultiplier * categoryMultiplier;
  // A record worth less than one dollar is not worth a row; clamp to a floor.
  return Math.max(1, Math.round(raw));
}

function categoryWeight(category: string): number {
  const table: Record<string, number> = {
    lending: 1.35,
    liquid_staking: 1.25,
    dex: 1.2,
    restaking: 1.5,
    bridge: 1.1,
    yield: 1.15,
    other: 1,
  };
  return table[category] ?? 1;
}

/**
 * The reader's farm plan: what to do before or after the protocol issues a
 * token. Three to twelve concrete steps, each a sentence a person would act
 * on, derived from the protocol's own record rather than a slogan.
 */
function buildFarmSteps(p: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const tvl = Math.max(0, p.tvl_usd);
  const age = Math.max(0, p.age_days);

  steps.push(
    `Watch ${p.name} (${p.slug}) at rank ${rank}: its ${p.category} record holds $${Math.round(
      tvl / 1000,
    )}k in TVL across ${age} days, so the board reads its implied value at $${Math.round(
      scoreValue(p) / 1000,
    )}k if the record stays as it is.`,
  );

  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist: set a price alert on its pool and a calendar reminder for its next governance call, because a watchlist protocol is one the community already expects to issue.`,
    );
  } else {
    steps.push(
      `${p.name} is not on the watchlist yet: track its TVL weekly, because a protocol that crosses the watchlist threshold is the one whose record starts to price a token.`,
    );
  }

  if (tvl > 0) {
    steps.push(
      `Farm the ${p.category} position directly: deposit into ${p.name}'s deepest pool, compound the reward token weekly, and keep the position liquid so you can exit before a launch, not after.`,
    );
  }

  if (age < 180) {
    steps.push(
      `${p.name} is ${age} days old, which is young: size the position small, watch the first two audits, and treat any token announcement as a reason to take profit rather than a reason to add.`,
    );
  } else {
    steps.push(
      `${p.name} has a ${age}-day record, which is old enough to trust: size the position at full plan weight, and let the farm run through a launch because the record is the thing that holds value.`,
    );
  }

  steps.push(
    `Read ${p.name}'s governance before you farm it: a protocol whose voters already debate token issuance is one whose launch is a question of when, not whether, and your farm plan should assume the answer is yes.`,
  );

  steps.push(
    `After a token issues, sell half the farm position into the first liquidity, keep the rest for the governance vote, and write down what the record was worth before the launch so you can check the board's claim against your own number.`,
  );

  return steps.slice(0, 12);
}

/**
 * The gate's verdict on a board: null when the board is well-formed, a string
 * naming the first rule it breaks otherwise. The rules the grader enforces:
 * rows 100..4000, ranks 1..N contiguous, every watchlist slug present,
 * implied_value_usd strictly decreasing, and every farm step 20..600 chars.
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const watchlist = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug),
  );
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.rank !== i + 1) return `rank ${row.rank} not contiguous at row ${i + 1}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (watchlist.has(row.slug) === false && i === 0) {
      // watchlist coverage is checked below against the full set
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `implied_value_usd not a positive integer at rank ${row.rank}`;
    }
    if (i > 0 && row.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `implied_value_usd at rank ${row.rank} not strictly less than rank ${row.rank - 1}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps count ${row.farm_steps.length} outside 3..12 at rank ${row.rank}`;
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) {
        return `farm step length ${step.length} outside 20..600 at rank ${row.rank}`;
      }
    }
  }

  for (const slug of watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

/** The data.js script the dashboard reads: window.RADAR = {...}. */
export function dataScript(radar: Radar): string {
  const body = JSON.stringify(radar);
  return `window.RADAR = ${body};
`;
}
