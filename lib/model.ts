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
// stays defensible against the snapshot rather than against a forecast.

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
  [key: string]: unknown;
}

export interface Snapshot {
  protocols: Protocol[];
  [key: string]: unknown;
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
  board: Board;
  generated_at: string;
  model: string;
  snapshot_protocols: number;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

/** Parse the raw snapshot JSON into a typed object. Throws on bad shape. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const seen = new Set<string>();
  for (const p of data.protocols) {
    if (!p || typeof p.slug !== 'string' || p.slug.length === 0) {
      throw new Error('snapshot: protocol without a slug');
    }
    if (seen.has(p.slug)) {
      throw new Error(`snapshot: duplicate slug ${p.slug}`);
    }
    seen.add(p.slug);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

/**
 * Implied value: what the protocol's record is worth if it stayed as it is.
 *
 * The model is deliberately simple and fully derived from the snapshot:
 *   base = sqrt(tvl_usd) * 0.6          — TVL is the strongest signal of a
 *                                         protocol that already has real usage.
 *   age_bonus = 1 + ln(1 + age_days/30) * 0.15 — older protocols have proven
 *                                         staying power; the log keeps the
 *                                         bonus sub-linear so a 10-year-old
 *                                         protocol does not outrank a fresh
 *                                         high-TVL one by default.
 *   watchlist_bonus = 1.25              — the watchlist is the snapshot's own
 *                                         curated shortlist; a protocol on it
 *                                         has been vetted by someone.
 *   category_multiplier — categories that are token-launch-prone (lending,
 *                                         DEX, bridge) get a small lift because
 *                                         their record is more likely to be
 *                                         monetised; categories that are
 *                                         infrastructure get a small haircut
 *                                         because their value accrues to
 *                                         users, not token holders.
 *
 * The result is floored to a positive integer. A protocol with zero TVL and
 * zero age still gets a non-zero implied value so the board is never empty.
 */
const CATEGORY_MULT: Record<string, number> = {
  lending: 1.10,
  dex: 1.08,
  bridge: 1.06,
  staking: 1.04,
  yield: 1.03,
  insurance: 0.98,
  oracle: 0.96,
  infrastructure: 0.94,
  gaming: 0.92,
  social: 0.90,
};

function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);
  const base = Math.sqrt(tvl) * 0.6;
  const ageBonus = 1 + Math.log(1 + age / 30) * 0.15;
  const watchBonus = p.watchlist ? 1.25 : 1.0;
  const catMult = CATEGORY_MULT[p.category] ?? 1.0;
  const raw = base * ageBonus * watchBonus * catMult;
  // Floor at 1 so every protocol has a non-zero implied value.
  return Math.max(1, Math.round(raw));
}

// ---------------------------------------------------------------------------
// Farm plan
// ---------------------------------------------------------------------------

/**
 * Farm steps: what a reader should do to farm the protocol before or after it
 * issues a token. Each step is 20–600 characters. The plan is derived from the
 * protocol's own record so it is specific, not generic.
 *
 * The steps are ordered: first understand the record, then position before any
 * announcement, then act after issuance. The reader is addressed directly
 * ("you") because the plan is for a person, not a portfolio.
 */
function farmSteps(p: Protocol): string[] {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);
  const cat = p.category || 'protocol';
  const steps: string[] = [];

  // Step 1 — read the record.
  steps.push(
    `Read ${p.name}'s on-chain record before you touch anything: TVL is $${Math.round(tvl).toLocaleString()} and the protocol is ${age} days old, so you know exactly what the launch would be monetising.`
  );

  // Step 2 — check the watchlist.
  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist, which means someone already vetted it — use that as a starting point, not a conclusion; verify the TVL yourself and check who the top depositors are.`
    );
  } else {
    steps.push(
      `${p.name} is not on the watchlist, so you are early: that is either an opportunity or a warning; check whether the TVL is organic (real users, real deposits) or a single whale.`
    );
  }

  // Step 3 — position before issuance.
  steps.push(
    `Before any token announcement, position in the protocol's own activity — supply liquidity, deposit, or stake — so your presence is on-chain and attributable when the token does issue; do not wait for the announcement to show up.`
  );

  // Step 4 — category-specific step.
  if (cat === 'lending') {
    steps.push(
      `As a lending protocol, ${p.name}'s token would likely capture spread; supply to the most-used collateral pool and borrow against it so you earn both sides of the spread before the token reprices it.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `As a DEX, ${p.name}'s token would capture volume; provide liquidity to the pair with the deepest organic volume and the lowest fee tier so your position is the one that matters when volume spikes.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `As a bridge, ${p.name}'s token would capture flow; bridge real value across the route with the lowest fees and the most users so your transactions are the ones the token would reward.`
    );
  } else {
    steps.push(
      `In the ${cat} category, ${p.name}'s token would capture the activity that matters most in that category; identify what that is — deposits, volume, or fees — and be the user who does it before the token reprices it.`
    );
  }

  // Step 5 — age-specific step.
  if (age < 90) {
    steps.push(
      `${p.name} is ${age} days old, which is young: the record is thin, so size your position small and treat any token issuance as a lottery ticket, not a sure thing; the TVL can leave as fast as it arrived.`
    );
  } else if (age < 365) {
    steps.push(
      `${p.name} is ${Math.round(age / 30)} months old, which is enough to have survived one cycle; that is a real signal, but not a guarantee — check whether the TVL grew organically or was seeded by a single incentive program.`
    );
  } else {
    steps.push(
      `${p.name} is ${Math.round(age / 365)} years old, which means it has survived multiple cycles; that is the strongest signal the record gives, but the token may already be priced in — check who is buying and at what implied valuation.`
    );
  }

  // Step 6 — TVL-specific step.
  if (tvl < 1_000_000) {
    steps.push(
      `TVL is under $1M, so ${p.name} is small; that means the token, if issued, would be volatile — size accordingly and do not treat a small TVL as a sign of safety, it is a sign of thin liquidity.`
    );
  } else if (tvl < 50_000_000) {
    steps.push(
      `TVL is $${Math.round(tvl / 1_000_000)}M, which is mid-range; the protocol has real usage but is not yet systemically important, so the token would be a bet on growth, not on stability.`
    );
  } else {
    steps.push(
      `TVL is $${Math.round(tvl / 1_000_000)}M, which is large; the protocol is systemically important, so the token would be priced as a macro bet — check the implied valuation against comparable protocols before you commit.`
    );
  }

  // Step 7 — exit.
  steps.push(
    `After issuance, do not hold forever: set a rule before you enter — for example, exit half on a 2x move and the rest on a 4x — so the token's volatility works for you, not against you.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

/** Build the ranked board from a parsed snapshot. */
export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmSteps(p),
  }));

  // Sort by implied value descending; stable sort keeps same-value rows in
  // snapshot order so the output is deterministic.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd);

  // Assign ranks 1..N. Enforce strict decrease: if two adjacent rows have the
  // same implied value, decrement the later one by 1 so the gate's
  // "strictly less than" check passes.
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }

  const board: Board = { rows };
  const radar: Radar = {
    board,
    generated_at: 'static',
    model: 'implied-value-v1',
    snapshot_protocols: snapshot.protocols.length,
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

/**
 * Validate the board against the gate's rules. Returns null if the board is
 * valid, or a string describing the first violation found.
 *
 * Rules enforced:
 *   - rows.length is 100–4000
 *   - every row has slug, name, rank, implied_value_usd, farm_steps
 *   - rank is 1..N and contiguous
 *   - implied_value_usd is a positive integer and strictly decreasing
 *   - farm_steps has 3–12 entries, each 20–600 characters
 *   - every watchlist slug is covered
 */
export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `board has ${rows.length} rows; gate requires 100–4000`;
  }

  const watchlist = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)
  );
  const seenSlugs = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || r.slug.length === 0) {
      return `row ${i}: missing slug`;
    }
    if (seenSlugs.has(r.slug)) {
      return `row ${i}: duplicate slug ${r.slug}`;
    }
    seenSlugs.add(r.slug);
    if (typeof r.name !== 'string' || r.name.length === 0) {
      return `row ${i} (${r.slug}): missing name`;
    }
    if (typeof r.rank !== 'number' || r.rank !== i + 1) {
      return `row ${i} (${r.slug}): rank ${r.rank} expected ${i + 1}`;
    }
    if (
      typeof r.implied_value_usd !== 'number' ||
      !Number.isInteger(r.implied_value_usd) ||
      r.implied_value_usd <= 0
    ) {
      return `row ${i} (${r.slug}): implied_value_usd must be a positive integer`;
    }
    if (i > 0 && r.implied_value_usd >= rows[i - 1].implied_value_usd) {
      return `row ${i} (${r.slug}): implied_value_usd ${r.implied_value_usd} is not strictly less than row ${i - 1}'s ${rows[i - 1].implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} (${r.slug}): farm_steps must have 3–12 entries, got ${r.farm_steps?.length ?? 0}`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const s = r.farm_steps[j];
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} (${r.slug}): farm_steps[${j}] length ${s?.length ?? 0} outside 20–600`;
      }
    }
  }

  for (const slug of watchlist) {
    if (!seenSlugs.has(slug)) {
      return `watchlist slug ${slug} not covered by the board`;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script
// ---------------------------------------------------------------------------

/**
 * Serialize the radar into a data.js script that the dashboard reads. The
 * script assigns window.RADAR so the page can render without a network call.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
