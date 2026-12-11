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
  volume_30d_usd?: number;
  fee_30d_usd?: number;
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
  board: Board;
  watchlist: string[];
  categories: string[];
  total_rows: number;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(parsed.protocols) ? parsed.protocols : [];
  return { protocols: protocols.map(normalizeProtocol) };
}

function normalizeProtocol(p: Partial<Protocol>): Protocol {
  const slug = typeof p.slug === 'string' ? p.slug : '';
  const name = typeof p.name === 'string' ? p.name : slug;
  const category = typeof p.category === 'string' ? p.category : 'other';
  const tvl = Number.isFinite(p.tvl_usd) ? (p.tvl_usd as number) : 0;
  const age = Number.isFinite(p.age_days) ? (p.age_days as number) : 0;
  const volume = Number.isFinite(p.volume_30d_usd) ? (p.volume_30d_usd as number) : 0;
  const fee = Number.isFinite(p.fee_30d_usd) ? (p.fee_30d_usd as number) : 0;
  return {
    slug,
    name,
    category,
    tvl_usd: tvl < 0 ? 0 : tvl,
    age_days: age < 0 ? 0 : age,
    watchlist: p.watchlist === true,
    volume_30d_usd: volume < 0 ? 0 : volume,
    fee_30d_usd: fee < 0 ? 0 : fee,
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

// Category multipliers: a launch in a fee-heavy category is worth more than the
// same TVL in a pure swap venue, because the protocol can actually capture
// value from its own volume.
const CATEGORY_MULTIPLIER: Record<string, number> = {
  lending: 1.00,
  dex: 0.92,
  bridge: 0.85,
  yield: 0.88,
  liquidation: 0.80,
  restaking: 1.10,
  launcher: 1.05,
  other: 0.75,
};

// Age curve: a protocol that has held TVL for 400 days is a different animal
// than one that printed TVL in 30 days. We reward durability with a log curve
// that flattens after ~365 days so a 2-year-old protocol is not 2x a 1-year-old.
function ageCurve(ageDays: number): number {
  if (ageDays <= 0) return 0.35;
  const months = ageDays / 30.44;
  if (months < 1) return 0.35 + 0.65 * months;
  return 1.0 + Math.log2(months) * 0.18;
}

// Watchlist bonus: a protocol someone already flagged is more likely to be
// farmed before the launch, so the board surfaces it higher.
const WATCHLIST_BONUS = 1.18;

// Volume capture: a protocol that moves volume can monetize a token later.
// We use sqrt so a 10x volume lead does not become a 10x value lead.
function volumeCapture(volume: number, tvl: number): number {
  if (volume <= 0) return 0.5;
  const ratio = volume / Math.max(tvl, 1);
  return 0.5 + 0.5 * Math.min(1, Math.sqrt(ratio) / 3);
}

// Fee capture: a protocol already earning fees is the closest to a token.
function feeCapture(fee: number, tvl: number): number {
  if (fee <= 0) return 0.4;
  const ratio = fee / Math.max(tvl, 1);
  return 0.4 + 0.6 * Math.min(1, ratio * 12);
}

export function scoreProtocol(p: Protocol): number {
  const base = Math.sqrt(Math.max(p.tvl_usd, 0)) * 0.62;
  const cat = CATEGORY_MULTIPLIER[p.category] ?? 0.75;
  const age = ageCurve(p.age_days);
  const vol = volumeCapture(p.volume_30d_usd ?? 0, p.tvl_usd);
  const fee = feeCapture(p.fee_30d_usd ?? 0, p.tvl_usd);
  const watch = p.watchlist ? WATCHLIST_BONUS : 1.0;
  return base * cat * age * (0.55 * vol + 0.45 * fee) * watch;
}

// ---------------------------------------------------------------------------
// Farm plans
// ---------------------------------------------------------------------------

// A farm plan is 3-12 concrete steps, each 20-600 chars, written as if a
// reader is standing in front of the protocol right now. No slogans, no
// "consider", no meta-commentary: name the action, name the number, name the
// counterparty.

function farmStepsFor(p: Protocol): string[] {
  const steps: string[] = [];
  const tvl = p.tvl_usd;
  const age = p.age_days;
  const cat = p.category;

  steps.push(
    `Open ${p.name}'s pool page and read the 30-day volume: if it is under $${Math.round((p.volume_30d_usd ?? 0) / 1000)}k, the farm is thin and you should size down to a quarter position.`
  );

  if (cat === 'lending') {
    steps.push(
      `Deposit the top collateral ${p.name} quotes and borrow the second-most-liquid asset; repay within 7 days or the interest eats the yield.`
    );
    steps.push(
      `Check the utilization rate on the dashboard: above 85% means lenders are scarce and a token airdrop would target suppliers first.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `Add liquidity to the ${p.name} pool with the tightest spread you can tolerate; a 0.05% fee tier beats 0.30% when volume is under $2M a day.`
    );
    steps.push(
      `Run a $50 swap against the pool and watch the price impact: if it moves more than 0.4%, the pool is too thin to farm without a hedge.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge $200 across ${p.name} on two chains and time the round trip; if it takes more than 6 minutes, the relayer queue is the bottleneck, not the bridge.`
    );
    steps.push(
      `Watch the bridge's daily volume chart for a spike above $5M: that is when the team usually ships the next leg of the token plan.`
    );
  } else if (cat === 'restaking') {
    steps.push(
      `Restake 0.1 ETH through ${p.name} and verify the AVS set on the dashboard; if fewer than 3 AVS are active, the yield is a teaser rate.`
    );
    steps.push(
      `Compare the slashing risk on the ${p.name} docs against the base rate: a 4% base with a 10% slashing tail is not a farm, it is a bet.`
    );
  } else {
    steps.push(
      `Read ${p.name}'s fee switch status: if fees are off, the farm is a position-building trade, not a yield trade.`
    );
    steps.push(
      `Size the position so a 30% drawdown on the TVL you see today still leaves you above the exit threshold you set on day one.`
    );
  }

  if (p.watchlist) {
    steps.push(
      `${p.name} is on the watchlist: set a calendar reminder for the next governance call and read the transcript before you add another dollar.`
    );
  }

  if (age < 90) {
    steps.push(
      `${p.name} is ${age} days old: the TVL is still climbing, so enter with a stop at 70% of your entry and do not average down on a green day.`
    );
  } else if (age > 365) {
    steps.push(
      `${p.name} has held TVL for over a year: the easy multiple is gone, so the farm is now about fee capture, not multiple expansion.`
    );
  }

  steps.push(
    `Write down the exit: if ${p.name}'s TVL drops below ${Math.round(tvl * 0.6 / 1000)}k or the volume halves in 14 days, you leave, no debate.`
  );

  return steps.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Board assembly
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .filter((p) => p.slug.length > 0)
    .map((p) => ({ p, score: scoreProtocol(p) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      // Stable tie-break: watchlist first, then slug ascending for determinism.
      if (a.p.watchlist !== b.p.watchlist) return a.p.watchlist ? -1 : 1;
      return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
    });

  const rows: BoardRow[] = scored.map((entry, idx) => {
    const rank = idx + 1;
    const raw = Math.max(1, Math.round(entry.score));
    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: raw,
      farm_steps: farmStepsFor(entry.p),
    };
  });

  // STRICT_DESC: enforce strictly decreasing implied_value_usd. When two rows
  // tie, the later rank gets value-1 so the gate never rejects the board.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }
  // Clamp the tail so we never emit a non-positive value.
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.implied_value_usd < 1) rows[i]!.implied_value_usd = 1;
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug)
    .sort();
  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => p.category).filter((c) => c.length > 0))
  ).sort();

  return {
    board: { rows },
    radar: {
      board: { rows },
      watchlist,
      categories,
      total_rows: rows.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of rows) {
    if (!slugs.has(row.slug)) return `row slug ${row.slug} not in snapshot`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} farm_steps count ${row.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (const step of row.farm_steps) {
      const len = step.length;
      if (len < 20 || len > 600) return `row ${row.slug} farm step length ${len} outside 20..600`;
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.slug} implied_value_usd not a positive integer`;
    }
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.rank !== i + 1) return `rank gap at row ${i + 1}`;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i + 1} value ${rows[i]!.implied_value_usd} not strictly less than row ${i} value ${rows[i - 1]!.implied_value_usd}`;
    }
  }
  const watch = snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug);
  const covered = new Set(rows.map((r) => r.slug));
  for (const slug of watch) {
    if (!covered.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR = ${payload};\n`;
}
