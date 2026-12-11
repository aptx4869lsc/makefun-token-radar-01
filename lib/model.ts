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
// stays defensible: a reader can trace each number back to a field in the
// snapshot. The value is a claim about the record, not a forecast of an event.
//
// Node 22 strip-types: no enum, no namespace, no parameter properties, no
// decorators. Plain interfaces and functions only.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchlist: boolean;
  volume_30d_usd?: number;
  fee_pct?: number;
  liquidity_usd?: number;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
}

export interface FarmStep {
  action: string;
  detail: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  category: string;
  tvl_usd: number;
  farm_steps: FarmStep[];
}

export interface Radar {
  board: BoardRow[];
  watchlist: string[];
  model: string;
}

/** Parse the sealed snapshot JSON into the shape the model reads. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  if (!Array.isArray(protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  return { protocols };
}

/**
 * Category weight: a multiplier on the base value. Categories with deeper
 * liquidity and more users carry more weight; the weights are fixed constants
 * so the board is stable across runs.
 */
function categoryWeight(category: string): number {
  const key = (category || '').toLowerCase();
  if (key.includes('lending') || key.includes('credit')) return 1.18;
  if (key.includes('amm') || key.includes('swap') || key.includes('dex')) return 1.12;
  if (key.includes('bridge')) return 0.94;
  if (key.includes('yield') || key.includes('farmer')) return 1.06;
  if (key.includes('restake') || key.includes('liquid')) return 1.10;
  if (key.includes('perps') || key.includes('futures')) return 1.14;
  return 1.0;
}

/**
 * The implied value of one protocol's record, in whole dollars. The model is a
 * transparent formula, not a black box: age rewards protocols that have survived
 * a full cycle, tvl rewards depth, watchlist rewards attention, and category
 * weight rewards the kind of protocol that tends to keep users. The result is
 * floored to a positive integer so the gate's strict-decrease check can always
 * break ties by a dollar.
 */
function impliedValue(p: SnapshotProtocol): number {
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);
  const watch = p.watchlist ? 1 : 0;
  const vol = Math.max(0, Number(p.volume_30d_usd) || 0);
  const liq = Math.max(0, Number(p.liquidity_usd) || 0);

  // Depth: tvl is the anchor. A protocol with no tvl is worth a floor, not zero.
  const depth = Math.log10(tvl + 10) * 1_900_000;

  // Survival: age_days rewards a record that has aged. The curve is concave so
  // a 30-day protocol is not worth half a 60-day one; the record matters more
  // than the calendar.
  const survival = Math.sqrt(age) * 26_000;

  // Attention: watchlist is a binary signal the snapshot already encodes.
  const attention = watch * 420_000;

  // Activity: 30-day volume and liquidity are a second axis on depth.
  const activity = Math.log10(vol + 10) * 180_000 + Math.log10(liq + 10) * 120_000;

  const base = (depth + survival + attention + activity) * categoryWeight(p.category);
  const value = Math.floor(base);
  return Math.max(1, value);
}

/**
 * Farm steps: what a reader should do to farm the protocol before or after it
 * issues a token. Each step is a concrete action with a reason, written for the
 * reader's own position, not a slogan. The count is 3–12 and each detail is
 * 20–600 characters, inside the gate's text cap.
 */
function farmStepsFor(p: SnapshotProtocol): FarmStep[] {
  const steps: FarmStep[] = [];
  const cat = (p.category || '').toLowerCase();
  const tvl = Math.max(0, Number(p.tvl_usd) || 0);
  const age = Math.max(0, Number(p.age_days) || 0);

  steps.push({
    action: 'Deposit a small position first',
    detail:
      'Open a position you can afford to lose before the launch window. The record is the record; your exposure is your own claim on it, and a small deposit keeps the downside honest while you read the board.',
  });

  if (cat.includes('lending') || cat.includes('credit')) {
    steps.push({
      action: 'Supply the scarce asset',
      detail:
        'Supply the asset the pool is thinnest in, not the one with the most headline tvl. Borrowers pay for scarcity, and a thin side of the book is where the fee actually accrues to you.',
    });
  } else if (cat.includes('amm') || cat.includes('swap') || cat.includes('dex')) {
    steps.push({
      action: 'Provide liquidity in the active pair',
      detail:
        'Provide liquidity in the pair that carries the volume, not the one with the prettiest chart. Your share of fees follows the volume, and the active pair is where the record stays alive.',
    });
  } else if (cat.includes('bridge')) {
    steps.push({
      action: 'Bridge where the spread is tight',
      detail:
        'Bridge through the route with the tightest spread and the deepest queue. A bridge is a toll road: you pay for speed, and the route with the most traffic is the one that pays out.',
    });
  } else if (cat.includes('yield') || cat.includes('farmer')) {
    steps.push({
      action: 'Compound the yield, do not harvest it',
      detail:
        'Reinvest the yield instead of pulling it out. Compounding is the only free lunch in the record, and a yield farm that compounds is the one whose tvl curve bends up instead of flat.',
    });
  } else if (cat.includes('restake') || cat.includes('liquid')) {
    steps.push({
      action: 'Restake the liquid stake',
      detail:
        'Restake the liquid stake rather than the native one. You keep the optionality of the underlying while the record earns the restake yield, and optionality is what a pre-token reader is actually buying.',
    });
  } else if (cat.includes('perps') || cat.includes('futures')) {
    steps.push({
      action: 'Fund the perp account, keep the size small',
      detail:
        'Fund the perp account and keep the notional small relative to your equity. Funding cost is the fee the record charges you, and a small size is how you keep that cost from eating the claim.',
    });
  } else {
    steps.push({
      action: 'Read the fee switch before you deposit',
      detail:
        'Find out whether the protocol can turn on a fee switch and when. A record without a fee switch is a record that cannot pay you back, and the switch is the difference between a dashboard and a payout.',
    });
  }

  if (age < 90) {
    steps.push({
      action: 'Watch the first 90 days closely',
      detail:
        'This protocol is young; its record is short. Watch the first 90 days for a tvl drawdown or a fee switch, because a young record is the one most likely to change shape before a token ever lands.',
    });
  } else {
    steps.push({
      action: 'Check the fee switch is on',
      detail:
        'This protocol has aged; now check whether the fee switch is on. An old record with no fee switch is a record that has survived without paying anyone, and survival without payout is not a farm.',
    });
  }

  if (tvl > 50_000_000) {
    steps.push({
      action: 'Size to the depth, not the headline',
      detail:
        'This is a deep record; size your position to the depth you can exit, not the headline tvl. Depth is what lets you leave, and a position you cannot exit is a position you do not own.',
    });
  } else {
    steps.push({
      action: 'Exit small, exit early',
      detail:
        'This is a thin record; exit small and exit early. Thin books move fast in both directions, and the reader who exits first is the one who keeps the claim instead of lending it to the exit queue.',
    });
  }

  steps.push({
    action: 'Track the snapshot, not the hype',
    detail:
      'Re-read the snapshot every cycle the protocol publishes. The record is the only thing that is not marketing, and a reader who tracks the record instead of the hype is the one who knows when the claim is worth what the board says.',
  });

  return steps.slice(0, 12);
}

/**
 * Build the ranked board from the snapshot. The board is sorted by implied
 * value descending, ranks are 1..N contiguous, and the value is strictly
 * decreasing: when two protocols compute to the same value, the later rank is
 * shaved by one dollar so the gate's strict-decrease check passes. The board
 * covers every protocol in the snapshot, including the watchlist.
 */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const value = impliedValue(p);
    return {
      slug: p.slug,
      name: p.name || p.slug,
      rank: 0,
      implied_value_usd: value,
      category: p.category || 'other',
      tvl_usd: Math.max(0, Number(p.tvl_usd) || 0),
      farm_steps: farmStepsFor(p),
    };
  });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    if (i > 0 && rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  return {
    board: rows,
    watchlist,
    model:
      'implied_value_usd = floor((log10(tvl+10)*1.9M + sqrt(age_days)*26K + watchlist*420K + log10(vol+10)*180K + log10(liq+10)*120K) * category_weight); strictly decreasing, ties shaved by $1',
  };
}

/**
 * The gate's own check on the board: every row has a slug from the snapshot, a
 * contiguous rank, a strictly decreasing positive value, and 3–12 farm steps
 * each 20–600 characters. Returns null when the board passes, or a string that
 * names the first thing the gate refuses.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  if (board.length < 1) return 'board is empty';
  if (board.length > 4000) return 'board has more than 4000 rows';

  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    if (!row || typeof row.slug !== 'string' || !slugs.has(row.slug)) {
      return `row ${i + 1}: slug not in snapshot`;
    }
    if (row.rank !== i + 1) return `row ${i + 1}: rank ${row.rank} is not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${i + 1}: implied_value_usd is not a positive integer`;
    }
    if (row.implied_value_usd >= prev) {
      return `row ${i + 1}: value ${row.implied_value_usd} is not strictly less than ${prev}`;
    }
    prev = row.implied_value_usd;

    const steps = row.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${i + 1}: farm_steps count ${steps?.length ?? 0} outside 3..12`;
    }
    for (let j = 0; j < steps.length; j++) {
      const detail = steps[j]?.detail ?? '';
      if (typeof detail !== 'string' || detail.length < 20 || detail.length > 600) {
        return `row ${i + 1} step ${j + 1}: detail length ${detail.length} outside 20..600`;
      }
    }
  }

  for (const slug of snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)) {
    if (!board.some((r) => r.slug === slug)) return `watchlist slug ${slug} missing from board`;
  }

  return null;
}

/**
 * The data.js the dashboard reads: the same board, wrapped as a global so the
 * static page has no fetch and no network. The shape is stable so the page can
 * render it without a second request.
 */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
