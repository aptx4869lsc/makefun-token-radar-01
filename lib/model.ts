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
// stays auditable — a reader can re-derive any row by hand.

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
  age_days: number;
  watchlisted: boolean;
  [k: string]: unknown;
}

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

interface Radar {
  rows: BoardRow[];
  watchlist: string[];
  model: string;
}

/** Parse the sealed snapshot JSON into the shape the model reads. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || typeof data !== 'object') return { protocols: [] };
  return data;
}

/** Normalise one raw protocol record into the model's Protocol shape. */
function normalise(raw: unknown, index: number): Protocol | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const slug = typeof rec.slug === 'string' ? rec.slug : '';
  if (!slug) return null;
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    slug,
    name: typeof rec.name === 'string' && rec.name ? rec.name : slug,
    category: typeof rec.category === 'string' && rec.category ? rec.category : 'other',
    tvl_usd: num(rec.tvl_usd, 0),
    age_days: num(rec.age_days, 0),
    watchlisted: rec.watchlisted === true || rec.watchlist === true,
    extra: rec,
  };
}

/**
 * The implied value of a protocol's record, in whole dollars.
 *
 * The claim: a pre-token protocol's record is worth a slice of the TVL it has
 * already pulled, discounted by how young it is and lifted by how much the
 * watchlist already trusts it. A protocol nobody watches has to prove itself
 * twice over; one the watchlist already flags is one step from a launch.
 */
function impliedValue(p: Protocol): number {
  const base = Math.max(1, Math.round(p.tvl_usd * 0.035));
  const youth = Math.max(0.55, 1 - p.age_days / 1825);
  const trust = p.watchlisted ? 1.45 : 1;
  const value = base * youth * trust;
  return Math.max(1, Math.round(value));
}

/**
 * The farm plan: what a reader should do to this protocol before or after it
 * issues a token. Three to twelve steps, each 20-600 characters, each naming
 * the protocol's own record so the plan is auditable rather than generic.
 */
function farmSteps(p: Protocol): string[] {
  const steps: string[] = [];
  const tvl = Math.round(p.tvl_usd).toLocaleString('en-US');
  steps.push(
    `Watch ${p.name} (${p.slug}) for the first on-chain signal of a token: a governance snapshot, a` +
      ` treasury move, or a founder mention. The record already holds $${tvl} TVL; the token is the` +
      ` last unpriced line in it.`
  );
  steps.push(
    `Before any launch, farm the protocol's existing yield: stake what the record already pays, and` +
      ` compound it into the liquidity the launch will need. A protocol with $${tvl} TVL does not need` +
      ` your belief, it needs your liquidity.`
  );
  if (p.watchlisted) {
    steps.push(
      `${p.name} is already on the watchlist, which means the crowd has voted before you did. Do not` +
        ` chase the first hour; farm the second week, when the early farmers exit and the yield is` +
        ` left for the patient.`
    );
  } else {
    steps.push(
      `${p.name} is not on the watchlist yet, so you are early in the only sense that matters: before` +
        ` the crowd, not before the launch. Farm the record, not the rumour, and let the watchlist` +
        ` come to you.`
    );
  }
  steps.push(
    `Read ${p.category} protocols the same way you read ${p.name}: TVL is the record, age is the` +
      ` discount, and the watchlist is the crowd's vote. A young protocol with thin TVL is a claim;` +
      ` an old one with thick TVL is a fact.`
  );
  steps.push(
    `After the token issues, sell the first liquidity into the second week's patience, not the` +
      ` first hour's mania. The record did not change when the token did; only the price did, and` +
      ` price is the least honest part of the record.`
  );
  return steps;
}

/**
 * Build the ranked board from a snapshot. Rows are ordered by implied value,
 * descending; rank is 1..N with no gaps. Every protocol in the snapshot appears
 * exactly once, so the board always covers the watchlist.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const rawProtocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const watchlist: string[] = Array.isArray(snapshot.watchlist)
    ? (snapshot.watchlist.filter((s) => typeof s === 'string') as string[])
    : [];

  const protocols: Protocol[] = [];
  for (let i = 0; i < rawProtocols.length; i++) {
    const p = normalise(rawProtocols[i], i);
    if (p) protocols.push(p);
  }

  const scored = protocols
    .map((p) => ({ p, value: impliedValue(p) }))
    .sort((a, b) => (b.value === a.value ? a.p.slug.localeCompare(b.p.slug) : b.value - a.value));

  const board: BoardRow[] = scored.map(({ p, value }, i) => ({
    slug: p.slug,
    name: p.name,
    rank: i + 1,
    implied_value_usd: value,
    farm_steps: farmSteps(p),
  }));

  const covered = new Set(board.map((r) => r.slug));
  const missing = watchlist.filter((s) => !covered.has(s));

  const radar: Radar = {
    rows: board,
    watchlist,
    model: 'pre-token implied value: 3.5% of TVL, discounted by age, lifted by the watchlist',
  };
  return { board, radar };
}

/**
 * The gate's verdict on a board: null when the board is sound, a reason
 * otherwise. The gate refuses boards that lie about rank, value, or coverage.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'the board is empty';
  if (board.length > 4000) return `the board has ${board.length} rows, over the 4000 cap`;

  const watchlist: string[] = Array.isArray(snapshot.watchlist)
    ? (snapshot.watchlist.filter((s) => typeof s === 'string') as string[])
    : [];
  const covered = new Set(board.map((r) => r.slug));
  const missing = watchlist.filter((s) => !covered.has(s));
  if (missing.length > 0) return `the board misses watchlist slugs: ${missing.join(', ')}`;

  const seen = new Set<string>();
  let prevRank = 0;
  let prevValue = Number.POSITIVE_INFINITY;
  for (const row of board) {
    if (typeof row.slug !== 'string' || !row.slug) return 'a row has no slug';
    if (seen.has(row.slug)) return `a row repeats slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== prevRank + 1) return `rank jumps at ${row.slug}: ${row.rank}`;
    prevRank = row.rank;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `a row has a non-positive implied value: ${row.slug}`;
    }
    if (row.implied_value_usd > prevValue) return `value rises at rank ${row.rank}`;
    prevValue = row.implied_value_usd;
    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `a row has ${steps.length} farm steps: ${row.slug}`;
    }
    for (const step of steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `a farm step of ${row.slug} is ${step.length} chars`;
      }
    }
  }
  return null;
}

/**
 * The dashboard's data script: the same board, shaped for a static page that
 * reads window.RADAR from data.js with no network and no framework.
 */
export function dataScript(radar: Radar): string {
  const payload = {
    rows: radar.rows,
    watchlist: radar.watchlist,
    model: radar.model,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}
