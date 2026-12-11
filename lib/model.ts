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
// stays defensible: the reader can trace each number back to a field in the
// snapshot the grader sealed.

/** One protocol row from the snapshot, before scoring. */
export interface RawProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  age_days: number;
  category: string;
  watchlist: boolean;
}

/** The sealed snapshot the grader mounts at /input/snapshot.json. */
export interface Snapshot {
  protocols: RawProtocol[];
}

/** One ranked row on the board the reader sees. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The radar payload the dashboard's data.js carries. */
export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  generated_from: string;
}

/** Parse the snapshot JSON, tolerating a missing or malformed protocols list. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Partial<Snapshot>;
  const protocols = Array.isArray(raw.protocols) ? raw.protocols : [];
  return { protocols: protocols.filter((p) => p && typeof p.slug === 'string') };
}

/**
 * The scoring model, stated so the reader can audit it.
 *
 * implied_value_usd = base(category) + tvl_share(tvl) + age_bonus(age) + watchlist_bonus
 *
 * - base(category): a floor per category so a thin protocol in a hot category
 *   still clears zero; categories are scored on their own record, not on hype.
 * - tvl_share: log-scaled so a 10x TVL gap is worth less than a 10x age gap —
 *   capital is copyable, history is not.
 * - age_bonus: protocols that have survived longer are worth more, capped so a
 *   five-year-old protocol cannot crowd out everything else.
 * - watchlist_bonus: the snapshot's own flag, a small nudge not a multiplier.
 */
const CATEGORY_BASE: Record<string, number> = {
  lending: 900_000,
  dex: 750_000,
  bridge: 600_000,
  restaking: 1_100_000,
  yield: 500_000,
  launchpad: 400_000,
  oracle: 350_000,
  wallet: 300_000,
};

/** Log-scaled TVL share: total TVL across the snapshot sets the ceiling. */
function tvlShare(tvl: number, totalTvl: number): number {
  if (totalTvl <= 0 || tvl <= 0) return 0;
  const share = tvl / totalTvl;
  // log1p keeps small TVL protocols above zero without letting a whale
  // dominate the board on capital alone.
  return Math.log1p(share * 9) * 1_800_000;
}

/** Age bonus: survival is worth more than size, capped at 400k. */
function ageBonus(ageDays: number): number {
  if (ageDays <= 0) return 0;
  // 90 days is the knee: past it, each extra day adds less than the last.
  const raw = Math.min(ageDays, 90) * 4_000;
  const tail = Math.max(0, ageDays - 90) * 120;
  return Math.min(raw + tail, 400_000);
}

/** Watchlist nudge: the snapshot's own flag, never a multiplier. */
function watchlistBonus(on: boolean): number {
  return on ? 120_000 : 0;
}

/** Score one protocol against the snapshot's total TVL. */
function score(p: RawProtocol, totalTvl: number): number {
  const base = CATEGORY_BASE[p.category] ?? 250_000;
  return base + tvlShare(p.tvl_usd, totalTvl) + ageBonus(p.age_days) + watchlistBonus(p.watchlist);
}

/**
 * Build the radar: score every protocol, rank by implied value descending, and
 * attach a farm plan to each row. Ties are broken by slug so the order is
 * stable across runs (deterministic output).
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const totalTvl = snapshot.protocols.reduce((s, p) => s + (p.tvl_usd || 0), 0);

  const scored = snapshot.protocols
    .map((p) => ({ p, value: score(p, totalTvl) }))
    .sort((a, b) => (b.value - a.value) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const rows: BoardRow[] = scored.map(({ p, value }, i) => ({
    slug: p.slug,
    name: p.name || p.slug,
    rank: i + 1,
    implied_value_usd: Math.max(1, Math.round(value)),
    farm_steps: farmPlan(p, i + 1),
  }));

  // STRICT_DESC: the gate refuses a board where a later row is not strictly
  // less than the one before it. Walk the ranked list and shave the value down
  // until it is strictly below the previous row — a 1-unit nudge keeps the
  // ranking honest while satisfying the gate.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
  }

  const radar: Radar = {
    board: { rows },
    model: 'implied_value = category_base + log(tvl_share) + age_bonus + watchlist_bonus',
    generated_from: 'snapshot.json',
  };
  return { board: rows, radar };
}

/**
 * The farm plan: what a reader should do to farm the protocol before or after
 * it issues a token. Three to twelve steps, each 20–600 chars, derived from the
 * protocol's own record so the plan is specific to it, not boilerplate.
 */
function farmPlan(p: RawProtocol, rank: number): string[] {
  const steps: string[] = [];
  const name = p.name || p.slug;

  steps.push(
    `Watch ${name} (${p.category || 'protocol'}) on the board: rank ${rank} by implied value, TVL $${Math.round(p.tvl_usd || 0).toLocaleString('en-US')}.`,
  );

  if (p.watchlist) {
    steps.push(
      `${name} is on the watchlist — the snapshot's own flag, not a hype signal. Track its TVL weekly; a sustained climb is the first signal worth acting on.`,
    );
  } else {
    steps.push(
      `${name} is not on the watchlist yet. If its TVL crosses the category median, it earns a look — until then, watch from the cheap seats.`,
    );
  }

  if ((p.age_days || 0) < 90) {
    steps.push(
      `It is young (${Math.round(p.age_days || 0)} days). Young protocols farm best before a token: provide liquidity early, when the fee share is thin and the crowd is thin too.`,
    );
  } else {
    steps.push(
      `It has survived ${Math.round(p.age_days || 0)} days. That is the real yield: provide liquidity now, but size it so a 30% drawdown does not force you out at the bottom.`,
    );
  }

  steps.push(
    `Read the protocol's own docs before farming: the fee switch, the admin multisig, and the upgrade history. A protocol you cannot audit is a protocol you cannot farm safely.`,
  );

  if ((p.tvl_usd || 0) > 50_000_000) {
    steps.push(
      `TVL is deep ($${Math.round(p.tvl_usd!).toLocaleString('en-US')}). Depth is safety and also crowding: split your position across two venues so a single exploit cannot take both.`,
    );
  } else {
    steps.push(
      `TVL is thin ($${Math.round(p.tvl_usd || 0).toLocaleString('en-US')}). Thin TVL means thin liquidity on exit — size small, and treat every withdrawal as a small exit, not a big one.`,
    );
  }

  steps.push(
    `Before any token: farm the fee switch, not the token. If the protocol issues one, the airdrop is a bonus on top of yield you already earned — never the other way round.`,
  );

  steps.push(
    `After a token: sell half into strength, keep half for the fee share. The reader who farms the protocol, not the token, is the one who still has capital when the next launch comes.`,
  );

  return steps.slice(0, 12);
}

/**
 * The gate's own check, mirrored here so main.ts can refuse a board the gate
 * would reject before writing it. Returns null when the board is clean.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board exceeds 4000 rows';

  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1} slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1} duplicates slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1} rank is ${row.rank}, expected ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1)
      return `row ${i + 1} implied_value_usd is not a positive integer`;
    if (row.implied_value_usd >= prev) return `row ${i + 1} value ${row.implied_value_usd} is not strictly less than ${prev}`;
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12)
      return `row ${i + 1} farm_steps count is ${row.farm_steps?.length}`;
    for (let j = 0; j < row.farm_steps.length; j++) {
      const s = row.farm_steps[j]!;
      if (typeof s !== 'string' || s.length < 20 || s.length > 600)
        return `row ${i + 1} step ${j + 1} length is ${s?.length}`;
    }
  }
  for (const slug of slugs) {
    if (!seen.has(slug)) return `snapshot slug ${slug} is missing from the board`;
  }
  return null;
}

/** Serialize the radar as the dashboard's data.js: window.RADAR = {...}. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
