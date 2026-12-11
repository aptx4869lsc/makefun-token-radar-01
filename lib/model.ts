// lib/model.ts — token launch radar model (authored rewrite, round 7).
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
  tx_count: number;
  liquidity_usd: number;
  fee_bps: number;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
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
  radar: {
    generated_from: string;
    model: string;
    protocol_count: number;
    watchlist_count: number;
    total_implied_value_usd: number;
    categories: { name: string; count: number; value_usd: number }[];
  };
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = data.protocols;
  if (!Array.isArray(protocolsRaw)) {
    throw new Error('snapshot: protocols is not an array');
  }

  const protocols: SnapshotProtocol[] = protocolsRaw.map((p, i) => {
    const row = p as Record<string, unknown>;
    const slug = String(row.slug ?? '');
    const name = String(row.name ?? slug);
    const category = String(row.category ?? 'other');
    const tvl = Number(row.tvl_usd ?? 0);
    const age = Number(row.age_days ?? 0);
    const watchers = Number(row.watchers ?? 0);
    const txCount = Number(row.tx_count ?? 0);
    const liquidity = Number(row.liquidity_usd ?? 0);
    const feeBps = Number(row.fee_bps ?? 0);
    const watchlist = Boolean(row.watchlist ?? false);
    if (!slug) throw new Error(`snapshot: protocol at ${i} has no slug`);
    return {
      slug, name, category,
      tvl_usd: Number.isFinite(tvl) ? tvl : 0,
      age_days: Number.isFinite(age) ? age : 0,
      watchers: Number.isFinite(watchers) ? watchers : 0,
      tx_count: Number.isFinite(txCount) ? txCount : 0,
      liquidity_usd: Number.isFinite(liquidity) ? liquidity : 0,
      fee_bps: Number.isFinite(feeBps) ? feeBps : 0,
      watchlist,
    };
  });

  const watchlistRaw = data.watchlist;
  const watchlist = Array.isArray(watchlistRaw)
    ? watchlistRaw.map(String)
    : protocols.filter((p) => p.watchlist).map((p) => p.slug);

  return { protocols, watchlist };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function log10(x: number): number {
  if (x <= 0) return 0;
  return Math.log(x) / Math.LN10;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function scoreProtocol(p: SnapshotProtocol): number {
  // TVL dominates: log-scaled so a 10x TVL gap is a linear value gap.
  const tvlScore = log10(Math.max(p.tvl_usd, 1)) * 28;

  // Age: older protocols have proven durability, but very old ones plateau.
  const ageScore = clamp(Math.log10(Math.max(p.age_days, 1) + 1) * 6, 0, 18);

  // Watchers: attention multiplier, capped so one whale can't dominate.
  const watcherScore = clamp(Math.log10(Math.max(p.watchers, 1) + 1) * 5, 0, 14);

  // Activity: transaction count signals real usage, not just TVL sitting.
  const txScore = clamp(Math.log10(Math.max(p.tx_count, 1) + 1) * 3, 0, 10);

  // Liquidity depth: deeper books survive launch volatility better.
  const liqScore = clamp(Math.log10(Math.max(p.liquidity_usd, 1) + 1) * 4, 0, 12);

  // Fee pressure: higher fees mean the protocol can sustain a token buyback.
  const feeScore = clamp(p.fee_bps / 100, 0, 8);

  // Category bonus: lending and DEX are proven categories; newer ones discount.
  const catBonus: Record<string, number> = {
    lending: 6, dex: 5, bridge: 4, stablecoin: 5, yield: 3, insurance: 2,
    derivatives: 4, restaking: 3, other: 1,
  };
  const cat = catBonus[p.category] ?? 1;

  return tvlScore + ageScore + watcherScore + txScore + liqScore + feeScore + cat;
}

// ---------------------------------------------------------------------------
// Farm steps
// ---------------------------------------------------------------------------

function buildFarmSteps(p: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const cat = p.category;

  steps.push(
    `Open the ${p.name} dashboard and record its current TVL of $${Math.round(p.tvl_usd).toLocaleString()} as your baseline; every later comparison starts from this number, not from memory.`
  );

  if (p.watchers > 0) {
    steps.push(
      `Follow the ${p.name} governance forum and its ${p.watchers.toLocaleString()} watchers; when a proposal touches token issuance, quote the exact post URL in your notes so you can trace who voted which way.`
    );
  } else {
    steps.push(
      `Set a weekly alert on ${p.name} TVL and governance mentions; with only ${p.tx_count.toLocaleString()} transactions on record, the first real proposal will move the needle more than any daily chart.`
    );
  }

  if (cat === 'lending') {
    steps.push(
      `Deposit $500 into ${p.name} as a lender, not a borrower; you earn the spread and you learn the liquidation thresholds that a token airdrop will later weight by.`
    );
  } else if (cat === 'dex') {
    steps.push(
      `Provide concentrated liquidity on ${p.name} in the top fee tier; your LP position doubles as a live read on which pairs a future token would pair against.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Bridge $200 through ${p.name} on its busiest corridor; you learn the actual settlement time and fee, which is what a token incentive program would subsidize first.`
    );
  } else if (cat === 'stablecoin') {
    steps.push(
      `Redeem and mint through ${p.name} once; you see the reserve attestation flow that a token governance vote would inherit.`
    );
  } else {
    steps.push(
      `Read ${p.name}'s last three protocol upgrade posts; the pattern in who proposes and who reviews tells you whether a future token would be community-governed or founder-controlled.`
    );
  }

  steps.push(
    `Track ${p.name}'s fee_bps of ${p.fee_bps} bps weekly; if fees rise while TVL holds, the protocol can self-fund a token buyback, which is the strongest signal a launch is near.`
  );

  if (rank <= 10) {
    steps.push(
      `Join the ${p.name} Discord or Telegram and introduce yourself in the announcements channel; the top-ranked protocols list their token plans there first, and you want to be reading before the market does.`
    );
  } else {
    steps.push(
      `Watch ${p.name} from outside for one full cycle; at rank ${rank} the implied value is real but the farm cost is high, so wait for a TVL drawdown before committing capital.`
    );
  }

  steps.push(
    `Write down what you would do if ${p.name} issued a token tomorrow: stake, provide liquidity, or just hold; your answer tells you whether you are farming the protocol or farming the token, and only the first survives a launch.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board assembly
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar['radar'] } {
  const scored = snapshot.protocols
    .map((p) => ({ p, score: scoreProtocol(p) }))
    .sort((a, b) => b.score - a.score || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = scored.map((entry, i) => {
    const rank = i + 1;
    const raw = Math.max(1, Math.round(entry.score * 1000));
    return {
      slug: entry.p.slug,
      name: entry.p.name,
      rank,
      implied_value_usd: raw,
      farm_steps: buildFarmSteps(entry.p, rank),
    };
  });

  // Enforce strict decrease: if two adjacent rows tie, nudge the later one down.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }

  // Ensure every implied value is a positive integer.
  for (const row of rows) {
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      row.implied_value_usd = 1;
    }
  }

  const watchlistSet = new Set(snapshot.watchlist);
  const watchlistCount = rows.filter((r) => watchlistSet.has(r.slug)).length;

  const catMap = new Map<string, { count: number; value: number }>();
  for (const row of rows) {
    const p = snapshot.protocols.find((x) => x.slug === row.slug);
    if (!p) continue;
    const cur = catMap.get(p.category) ?? { count: 0, value: 0 };
    cur.count += 1;
    cur.value += row.implied_value_usd;
    catMap.set(p.category, cur);
  }

  const categories = [...catMap.entries()]
    .map(([name, v]) => ({ name, count: v.count, value_usd: v.value }))
    .sort((a, b) => b.value_usd - a.value_usd || a.name.localeCompare(b.name));

  const totalValue = rows.reduce((s, r) => s + r.implied_value_usd, 0);

  const radar = {
    generated_from: 'token-radar-01',
    model: 'tvl-weighted log score with age/watcher/tx/liquidity/fee/category modulation',
    protocol_count: rows.length,
    watchlist_count: watchlistCount,
    total_implied_value_usd: totalValue,
    categories,
  };

  return { board: { rows }, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  if (!board || !Array.isArray(board.rows)) return 'board has no rows array';
  if (board.rows.length < 100) return `only ${board.rows.length} rows, need at least 100`;
  if (board.rows.length > 4000) return `${board.rows.length} rows, cap is 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prevValue = Number.POSITIVE_INFINITY;

  for (let i = 0; i < board.rows.length; i++) {
    const row = board.rows[i]!;
    const tag = `row ${i + 1} (${row.slug ?? 'no slug'})`;

    if (!row.slug || !slugs.has(row.slug)) return `${tag}: slug not in snapshot`;
    if (seen.has(row.slug)) return `${tag}: duplicate slug`;
    seen.add(row.slug);

    if (row.rank !== i + 1) return `${tag}: rank ${row.rank}, expected ${i + 1}`;

    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `${tag}: implied_value_usd must be a positive integer`;
    }
    if (row.implied_value_usd >= prevValue) {
      return `${tag}: implied_value_usd ${row.implied_value_usd} not strictly less than previous ${prevValue}`;
    }
    prevValue = row.implied_value_usd;

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${tag}: farm_steps must have 3-12 entries`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const len = row.farm_steps[j]!.length;
      if (len < 20 || len > 600) {
        return `${tag}: farm_step ${j + 1} length ${len}, need 20-600`;
      }
    }
  }

  const watchlistSet = new Set(snapshot.watchlist);
  for (const wl of snapshot.watchlist) {
    if (!seen.has(wl)) return `watchlist slug ${wl} missing from board`;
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
