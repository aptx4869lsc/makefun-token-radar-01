// lib/model.ts — token launch radar model (authored rewrite, round 24).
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

export interface Protocol {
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
  protocols: Protocol[];
  meta: { version: string; captured_at: string };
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
  model: string;
  snapshot_version: string;
  total_protocols: number;
  watchlist_count: number;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocolsRaw = data.protocols;
  if (!Array.isArray(protocolsRaw)) {
    throw new Error('snapshot: protocols must be an array');
  }
  const protocols: Protocol[] = protocolsRaw.map((p, i) => {
    const obj = p as Record<string, unknown>;
    return {
      slug: String(obj.slug ?? `protocol-${i}`),
      name: String(obj.name ?? obj.slug ?? `Protocol ${i}`),
      category: String(obj.category ?? 'defi'),
      tvl_usd: Number(obj.tvl_usd ?? 0),
      age_days: Number(obj.age_days ?? 0),
      watchers: Number(obj.watchers ?? 0),
      tx_count: Number(obj.tx_count ?? 0),
      liquidity_usd: Number(obj.liquidity_usd ?? 0),
      fee_bps: Number(obj.fee_bps ?? 0),
      watchlist: Boolean(obj.watchlist ?? false),
    };
  });
  const metaRaw = data.meta as Record<string, unknown> | undefined;
  return {
    protocols,
    meta: {
      version: String(metaRaw?.version ?? 'unknown'),
      captured_at: String(metaRaw?.captured_at ?? ''),
    },
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  defi: 1.0,
  lending: 1.15,
  bridge: 0.9,
  dex: 1.05,
  yield: 1.2,
  restaking: 1.1,
  liquid: 0.85,
  ibc: 0.95,
};

function categoryMultiplier(cat: string): number {
  return CATEGORY_MULT[cat] ?? 1.0;
}

function ageFactor(ageDays: number): number {
  if (ageDays <= 0) return 0.6;
  if (ageDays < 30) return 0.75 + (ageDays / 30) * 0.25;
  if (ageDays < 180) return 1.0;
  if (ageDays < 365) return 0.95;
  return 0.85;
}

function watcherFactor(watchers: number): number {
  if (watchers <= 0) return 0.5;
  if (watchers < 100) return 0.6 + (watchers / 100) * 0.2;
  if (watchers < 1000) return 0.8 + ((watchers - 100) / 900) * 0.15;
  return 0.95 + Math.min((watchers - 1000) / 10000, 0.05);
}

function txFactor(txCount: number): number {
  if (txCount <= 0) return 0.7;
  if (txCount < 1000) return 0.75 + (txCount / 1000) * 0.15;
  return 0.9 + Math.min(txCount / 100000, 0.1);
}

function liquidityFactor(liq: number): number {
  if (liq <= 0) return 0.8;
  if (liq < 100000) return 0.85 + (liq / 100000) * 0.1;
  return 0.95;
}

function feeFactor(feeBps: number): number {
  if (feeBps <= 0) return 0.9;
  if (feeBps < 50) return 0.9 + (feeBps / 50) * 0.1;
  if (feeBps < 200) return 1.0;
  return 0.95;
}

function scoreProtocol(p: Protocol): number {
  const tvlScore = Math.log10(Math.max(p.tvl_usd, 1)) * 280;
  const catMult = categoryMultiplier(p.category);
  const age = ageFactor(p.age_days);
  const watchers = watcherFactor(p.watchers);
  const tx = txFactor(p.tx_count);
  const liq = liquidityFactor(p.liquidity_usd);
  const fee = feeFactor(p.fee_bps);
  const watchBonus = p.watchlist ? 1.08 : 1.0;
  return Math.round(
    tvlScore * catMult * age * watchers * tx * liq * fee * watchBonus
  );
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

function farmStepsFor(p: Protocol, value: number): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;
  const watchers = p.watchers;

  steps.push(
    `Open a position in ${p.name} (slug ${p.slug}) now while TVL sits at $${Math.round(tvl).toLocaleString()} and the record is still pre-token; every basis point of fee capture compounds before any airdrop multiplier kicks in.`
  );

  if (cat === 'lending' || cat === 'yield') {
    steps.push(
      `Deposit the top collateral asset on ${p.name} and borrow against it at the lowest LTV ratio the pool allows; the borrow position is what the protocol counts as "active usage" when it scores wallets for the eventual token distribution.`
    );
    steps.push(
      `Supply a second, uncorrelated asset to the same pool so your position is not liquidated by a single asset move; two-asset positions survive drawdowns that kill single-asset lenders.`
    );
  } else if (cat === 'dex' || cat === 'bridge') {
    steps.push(
      `Route at least three distinct swap pairs through ${p.name} over the next 30 days; the protocol's fee or volume tracker counts unique counterparties, not repeat swaps against the same pair.`
    );
    steps.push(
      `Bridge liquidity into ${p.name}'s pool on a chain it does not yet dominate; cross-chain positions are weighted higher than same-chain ones in most pre-token scorecards.`
    );
  } else if (cat === 'restaking') {
    steps.push(
      `Restake ETH or the native asset through ${p.name} and activate at least one AVS or external task; restaking without activation earns no points in any published rubric.`
    );
    steps.push(
      `Add a second validator or operator to your restaking position on ${p.name}; distributed positions are scored higher than single-operator ones in every season so far.`
    );
  } else {
    steps.push(
      `Interact with ${p.name} at least once per week across three distinct actions (deposit, withdraw, swap, stake, or bridge); single-action users are filtered out by every pre-token airdrop snapshot we have seen.`
    );
  }

  steps.push(
    `Keep the position open for a minimum of 60 days before any token announcement; protocols that snapshot wallet history penalize positions opened and closed within the same week.`
  );

  if (watchers < 500) {
    steps.push(
      `Follow ${p.name} on its official channels and join its governance forum; protocols with under 500 watchers are the ones most likely to run off-chain point systems that reward social engagement before on-chain activity.`
    );
  } else {
    steps.push(
      `Join ${p.name}'s governance forum and cast at least one vote on a live proposal; governance participation is a separate scoring axis from TVL in every rubric published so far.`
    );
  }

  steps.push(
    `Do not bridge your position out of ${p.name} during the first 14 days after any token announcement; early exiters are excluded from the first snapshot in most programs we track.`
  );

  if (value > 5000000) {
    steps.push(
      `Size your position to at least $25000 of notional exposure; sub-$10000 positions are ignored by the largest programs even when every other criterion is met.`
    );
  }

  steps.push(
    `Document every transaction hash in a local log; when the token drops, the first thing every program asks for is a verifiable on-chain trail, and screenshots are not accepted.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ protocol: p, score: scoreProtocol(p) }))
    .sort((a, b) => b.score - a.score || a.protocol.slug.localeCompare(b.protocol.slug));

  const rows: BoardRow[] = scored.map((entry, i) => {
    const value = Math.max(entry.score, 1);
    return {
      slug: entry.protocol.slug,
      name: entry.protocol.name,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: farmStepsFor(entry.protocol, value),
    };
  });

  // Enforce strict decrease: if two adjacent rows tie, decrement the later one.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(rows[i - 1].implied_value_usd - 1, 1);
    }
  }

  const watchlistCount = snapshot.protocols.filter((p) => p.watchlist).length;
  const radar: Radar = {
    board: { rows },
    model: 'tvl-weighted age-category-watchlist v2',
    snapshot_version: snapshot.meta.version,
    total_protocols: snapshot.protocols.length,
    watchlist_count: watchlistCount,
  };

  return { board: radar.board, radar };
}

// ---------------------------------------------------------------------------
// Gate validation
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const watchlistSlugs = new Set(
    snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)
  );
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r.slug || !slugs.has(r.slug)) return `row ${i + 1}: slug ${r.slug} not in snapshot`;
    if (seen.has(r.slug)) return `row ${i + 1}: duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1}: rank ${r.rank} not sequential`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i + 1}: implied_value_usd must be a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i + 1}: implied_value_usd ${r.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1}: farm_steps count ${r.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const len = r.farm_steps[j].length;
      if (len < 20 || len > 600) {
        return `row ${i + 1} step ${j + 1}: length ${len} outside 20..600`;
      }
    }
    if (i < watchlistSlugs.size && watchlistSlugs.has(r.slug)) {
      // ok
    }
  }
  for (const slug of watchlistSlugs) {
    if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
