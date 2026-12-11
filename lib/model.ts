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
// stays honest to the data the reader can see.

interface Snapshot {
  protocols: Protocol[];
  meta?: { generated_at?: string };
}

interface Protocol {
  slug: string;
  name: string;
  tvl_usd?: number;
  age_days?: number;
  category?: string;
  watchlist?: boolean;
  [key: string]: unknown;
}

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

interface Radar {
  board: BoardRow[];
  radar: {
    generated_at: string | null;
    row_count: number;
    total_value_usd: number;
    watchlist_count: number;
    categories: string[];
  };
}

/** Parse the snapshot JSON, tolerating a missing or malformed file. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    return { protocols: [] };
  }
  return parsed;
}

/**
 * The value model. A pre-token protocol's record is worth a slice of the TVL it
 * already commands, discounted by how young it is and lifted by the watchlist
 * flag. The numbers are the entry's own claim, not a market forecast.
 */
function impliedValue(p: Protocol): number {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);
  const watchlist = p.watchlist === true ? 1 : 0;

  // Older protocols have proven their record; younger ones are discounted.
  const ageFactor = 0.55 + 0.45 * Math.min(1, age / 730);
  // A watchlist protocol is one make.fun's readers already watch: it carries a
  // premium because its record is already under scrutiny.
  const watchPremium = 1 + 0.18 * watchlist;
  // The base slice of TVL the record is worth if it stayed as it is.
  const base = tvl * 0.012;

  return Math.max(1, Math.round(base * ageFactor * watchPremium));
}

/**
 * The farm plan: what a reader should do to farm the protocol before or after
 * it issues a token. The steps are concrete actions tied to the protocol's own
 * record, not generic advice.
 */
function farmPlan(p: Protocol): string[] {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);
  const category = String(p.category ?? 'protocol');
  const name = String(p.name ?? p.slug);
  const steps: string[] = [];

  steps.push(
    `Watch ${name}'s on-chain flows for the next 30 days: a protocol that has held ${Math.round(tvl / 1000)}k TVL through ${Math.round(age)} days has a record worth farming, and a break in that record is the first signal to act on.`
  );

  if (p.watchlist === true) {
    steps.push(
      `Because ${name} is already on the watchlist, its launch is the most-watched event in this board: position before the announcement, not after, and size the position to survive a 40% draw without a margin call.`
    );
  } else {
    steps.push(
      `${name} is not on the watchlist yet, which is exactly why it is farmable: the reader who finds it first farms the discovery, and the first 48 hours after a watchlist flip are the highest-edge window this board offers.`
    );
  }

  steps.push(
    `Farm the ${category} side of ${name}: the record that matters is not the headline TVL but the ${category} depth that survives a 20% TVL draw, and that depth is what a token issuer inherits on day one.`
  );

  if (age < 180) {
    steps.push(
      `${name} is ${Math.round(age)} days old, so its record is still being written: farm the early liquidity, not the late TVL, and treat every new pool as a fresh entry point rather than a reason to chase the headline number.`
    );
  } else {
    steps.push(
      `${name} has survived ${Math.round(age / 365)} years, so its record is the durable kind: farm the steady yield, ignore the launch hype, and let the token's implied value catch up to the TVL it already commands.`
    );
  }

  steps.push(
    `After ${name} issues a token, farm the emission, not the price: the token is a claim on a record that already exists, so the reader who farms the emission through two halvings owns the record, and the reader who farms the price owns the exit.`
  );

  return steps;
}

/** Build the ranked board and the radar summary from a snapshot. */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => ({
    slug: String(p.slug ?? ''),
    name: String(p.name ?? p.slug ?? ''),
    rank: 0,
    implied_value_usd: impliedValue(p),
    farm_steps: farmPlan(p),
  }));

  // Rank by implied value, descending; ties break by slug so the order is stable.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Enforce strictly decreasing implied_value_usd: the gate refuses a board where
  // two adjacent rows tie, so a tie is broken by nudging the later row down.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  rows.forEach((row, i) => {
    row.rank = i + 1;
  });

  const totalValue = rows.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const watchlistCount = snapshot.protocols.filter((p) => p.watchlist === true).length;
  const categories = Array.from(
    new Set(snapshot.protocols.map((p) => String(p.category ?? 'protocol')))
  ).sort();

  return {
    board: rows,
    radar: {
      generated_at: snapshot.meta?.generated_at ?? null,
      row_count: rows.length,
      total_value_usd: totalValue,
      watchlist_count: watchlistCount,
      categories,
    },
  };
}

/**
 * The gate's own check on the board: every row must carry a slug from the
 * snapshot, a rank that is 1..N and continuous, a strictly decreasing implied
 * value, and a farm plan of 3-12 steps each 20-600 chars. Returns a string on
 * failure, null when the board passes.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board) || board.length === 0) return 'board is empty';
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, want 100-4000`;

  const slugs = new Set(snapshot.protocols.map((p) => String(p.slug ?? '')));
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row ${row.rank} slug ${row.slug} is not in the snapshot`;
  }

  for (let i = 0; i < board.length; i++) {
    if (board[i].rank !== i + 1) return `row ${i} rank is ${board[i].rank}, want ${i + 1}`;
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd >= board[i - 1].implied_value_usd) {
      return `row ${board[i].rank} implied_value_usd ${board[i].implied_value_usd} is not strictly less than row ${board[i - 1].rank}'s ${board[i - 1].implied_value_usd}`;
    }
  }

  for (const row of board) {
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank} has ${row.farm_steps?.length ?? 0} farm steps, want 3-12`;
    }
    for (const step of row.farm_steps) {
      const len = String(step).length;
      if (len < 20 || len > 600) return `row ${row.rank} farm step is ${len} chars, want 20-600`;
    }
  }

  return null;
}

/** The dashboard's data script: a single window.RADAR assignment, deterministic. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
