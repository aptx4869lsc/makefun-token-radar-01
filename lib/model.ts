// lib/model.ts — token launch radar model (authored rewrite, round 12).
//
// One sealed snapshot in, one ranked board out. The board answers two reader
// questions: what the protocol's record is worth if it stayed as it is
// (implied_value_usd), and what a reader should do to farm it before or after
// a token is issued (farm_steps). No clock, no randomness, no network: the
// same snapshot always yields the same bytes.
//
// Scoring shape: TVL carries most of the weight, age and category modulate it.
// A protocol nobody watches is worth less than the same TVL watched by many.
//
// Node 22 strip-types: no enum / namespace / parameter properties / decorators.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  launch_token: boolean;
  [key: string]: unknown;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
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
  watchlist: string[];
  model: string;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  if (!Array.isArray(data.watchlist)) {
    throw new Error('snapshot: watchlist must be an array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => {
    if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error(`snapshot: protocol at index ${i} is missing slug or name`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : 'other',
      tvl_usd: typeof p.tvl_usd === 'number' && p.tvl_usd > 0 ? p.tvl_usd : 0,
      age_days: typeof p.age_days === 'number' && p.age_days >= 0 ? p.age_days : 0,
      watchers: typeof p.watchers === 'number' && p.watchers >= 0 ? p.watchers : 0,
      launch_token: p.launch_token === true,
    };
  });
  const watchlist: string[] = data.watchlist.map((s) => String(s));
  return { protocols, watchlist };
}

// ---------------------------------------------------------------------------
// Scoring model
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  lending: 1.15,
  dex: 1.10,
  bridge: 1.05,
  yield: 1.08,
  restaking: 1.12,
  liquid_staking: 1.07,
  oracle: 1.03,
  insurance: 1.02,
  other: 1.0,
};

function categoryMultiplier(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function ageFactor(ageDays: number): number {
  if (ageDays <= 0) return 0.6;
  if (ageDays < 30) return 0.8;
  if (ageDays < 90) return 0.9;
  if (ageDays < 365) return 1.0;
  if (ageDays < 730) return 0.95;
  return 0.9;
}

function watcherFactor(watchers: number): number {
  if (watchers <= 0) return 0.5;
  if (watchers < 100) return 0.7;
  if (watchers < 1000) return 0.85;
  if (watchers < 10000) return 1.0;
  return 1.1;
}

function computeValue(p: SnapshotProtocol): number {
  const base = Math.sqrt(p.tvl_usd);
  const cat = categoryMultiplier(p.category);
  const age = ageFactor(p.age_days);
  const watch = watcherFactor(p.watchers);
  const raw = base * cat * age * watch;
  return Math.max(1, Math.round(raw));
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

function farmStepsFor(p: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;
  const age = p.age_days;

  steps.push(
    `Open the ${p.name} dashboard and read the ${cat} pool depth before you commit a single dollar; the record says TVL sits at $${Math.round(tvl).toLocaleString()} and that number is the floor, not the ceiling.`
  );

  if (age < 90) {
    steps.push(
      `This protocol is ${age} days old — young enough that a $50 test position teaches you more than a $500 one, so start small and watch the oracle lag for two full epochs before you scale.`
    );
  } else if (age < 365) {
    steps.push(
      `At ${age} days the protocol has survived its first year, which means the auditors found something worth fixing; read their post-mortem and check whether the fix actually shipped before you add a second position.`
    );
  } else {
    steps.push(
      `${p.name} has been running for ${age} days — long enough that the team has seen a full market cycle, so look at how they behaved in the last drawdown, not how they behave now.`
    );
  }

  if (p.watchers >= 1000) {
    steps.push(
      `${Math.round(p.watchers).toLocaleString()} people are watching this one — that attention is a double edge: it means liquidity when you want out, but it also means the crowd front-runs your entry, so use a limit order and wait three blocks.`
    );
  } else {
    steps.push(
      `Only ${Math.round(p.watchers)} watchers so far — you are early enough that your read of the code matters, so spend an hour in the contracts and write down the one thing you would change before the crowd arrives.`
    );
  }

  steps.push(
    `Rank ${rank} on the board is the market's current guess, not a promise; if the TVL drops 20 percent in a week the rank moves, so set a calendar reminder to re-score every Monday and let the number, not the narrative, decide.`
  );

  if (cat === 'lending' || cat === 'yield') {
    steps.push(
      `For a ${cat} venue the farm is the spread: deposit the stablecoin, borrow the volatile, and harvest the rate differential weekly — but never let the borrow ratio cross 70 percent or the liquidation engine becomes your landlord.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `On a ${cat} board the farm is the fee switch: provide liquidity to the pair with the deepest volume, claim fees every 48 hours, and rebalance when the pool ratio drifts more than 15 percent from the market price.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `A ${cat} protocol farms on the latency gap: deposit on the source chain, wait for the relayer, and if the bridge takes longer than 12 minutes you can arb the lag on the destination side before the rest of the market notices.`
    );
  } else if (cat === 'restaking' || cat === 'liquid_staking') {
    steps.push(
      `Restaking farms on the validator set: delegate to the operator with the lowest slashing history, compound the restaked yield every epoch, and pull your stake if the operator misses two duties in a row.`
    );
  } else {
    steps.push(
      `For ${cat} the farm is the data: stake the governance token if one exists, vote on every proposal that touches fees, and treat the team's Discord as a signal channel — when they go quiet, reduce exposure by half.`
    );
  }

  steps.push(
    `Before you add a dollar, write down the exit: if the TVL halves or the team misses a deadline, you leave — a farm plan without an exit is a donation, and ${p.name} at rank ${rank} is not worth donating to.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .filter((p) => !p.launch_token)
    .map((p) => ({ p, value: computeValue(p) }))
    .sort((a, b) => b.value - a.value || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = scored.map((entry, i) => {
    const rank = i + 1;
    let value = entry.value;
    if (i > 0 && value >= scored[i - 1].value) {
      value = scored[i - 1].value - 1;
    }
    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: Math.max(1, value),
      farm_steps: farmStepsFor(entry.p, rank),
    };
  });

  const board: Board = { rows };
  const radar: Radar = {
    board,
    watchlist: snapshot.watchlist,
    model: 'tvl-weighted sqrt model with category/age/watcher multipliers; strictly decreasing implied_value_usd',
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  if (!board || !Array.isArray(board.rows)) return 'board.rows is not an array';
  const rows = board.rows;
  if (rows.length < 1) return 'board has no rows';
  if (rows.length > 4000) return `board has ${rows.length} rows, cap is 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watch = new Set(snapshot.watchlist);
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string') return `row ${i} has no slug`;
    if (!slugs.has(r.slug)) return `row ${i} slug ${r.slug} is not in the snapshot`;
    if (r.rank !== i + 1) return `row ${i} rank is ${r.rank}, expected ${i + 1}`;
    if (typeof r.implied_value_usd !== 'number' || r.implied_value_usd < 1) {
      return `row ${i} implied_value_usd is not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i} implied_value_usd ${r.implied_value_usd} is not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i} farm_steps count is ${r.farm_steps?.length ?? 0}, need 3-12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const s = r.farm_steps[j];
      if (typeof s !== 'string' || s.length < 20 || s.length > 600) {
        return `row ${i} farm_step ${j} length is ${s?.length ?? 0}, need 20-600`;
      }
    }
  }
  for (const w of watch) {
    if (!rows.some((r) => r.slug === w)) return `watchlist slug ${w} is missing from the board`;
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
